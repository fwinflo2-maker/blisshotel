import { NextResponse } from 'next/server';
import { hotelManagementApi } from '@/server/platform-admin';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { createArchive, listArchives, readArchive, restoreArchive, saveArchive, wipeBusinessData } from '@/server/data-archive';

export const instant = false;
export const maxDuration = 300;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

export async function GET(request: Request) {
  return hotelManagementApi(async () => {
    const url = new URL(request.url);
    const download = url.searchParams.get('download');
    if (download) {
      const buffer = await readArchive(download);
      if (!buffer) throw new AppError(404, 'Archive introuvable.');
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${download.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return json({ archives: await listArchives() });
  });
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type') ?? '';

  // Restauration : envoi multipart d'un fichier ZIP d'archive.
  if (contentType.includes('multipart/form-data')) {
    return hotelManagementApi(async (actor) => {
      const form = await request.formData();
      const file = form.get('archive');
      if (!(file instanceof File)) throw new AppError(400, 'Aucun fichier d’archive reçu.');
      if (file.size > 200 * 1024 * 1024) throw new AppError(413, 'Archive trop volumineuse (max 200 Mo).');
      const buffer = Buffer.from(await file.arrayBuffer());
      const { restored } = await restoreArchive(buffer);
      await db.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'DANGER_ZONE_RESTORE',
          result: 'SUCCESS',
          details: { fileName: file.name, tables: restored },
        },
      });
      return json({ ok: true, restored });
    });
  }

  return hotelManagementApi(async (actor) => {
    const body = await request.json().catch(() => null) as { action?: string; confirm?: string } | null;
    if (body?.action === 'export') {
      const archive = await createArchive();
      const saved = await saveArchive(archive.buffer, archive.fileName);
      await db.auditLog.create({
        data: { actorId: actor.id, action: 'DANGER_ZONE_EXPORT', result: 'SUCCESS', details: { file: saved, tables: archive.tables } },
      });
      return json({ ok: true, file: saved, downloadUrl: `/api/super-admin/danger-zone?download=${encodeURIComponent(saved)}`, tables: archive.tables });
    }
    if (body?.action === 'reset') {
      if (body.confirm !== 'EFFACER') throw new AppError(400, 'Confirmation requise : saisissez EFFACER.');
      // Sauvegarde automatique avant effacement.
      const archive = await createArchive();
      const saved = await saveArchive(archive.buffer, archive.fileName);
      await wipeBusinessData();
      await db.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'DANGER_ZONE_RESET',
          result: 'SUCCESS',
          details: { archive: saved, wipedTables: Object.keys(archive.tables).length },
        },
      });
      return json({ ok: true, archive: saved, downloadUrl: `/api/super-admin/danger-zone?download=${encodeURIComponent(saved)}`, wipedTables: archive.tables });
    }
    throw new AppError(400, 'Action inconnue.');
  });
}
