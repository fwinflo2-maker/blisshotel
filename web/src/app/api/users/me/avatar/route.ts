import { NextResponse } from 'next/server';
import { requireSession } from '@/server/auth';
import { AppError } from '@/server/policy';
import { deleteAvatar, getAvatar, saveAvatar } from '@/server/avatars';

export const instant = false;

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function GET() {
  const session = await requireSession();
  const avatar = await getAvatar(session.user.id);
  if (!avatar) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(avatar.buffer), {
    headers: { 'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=300' },
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const contentType = request.headers.get('content-type') ?? '';
    let buffer: Buffer;
    let mime = '';
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) throw new AppError(400, 'Aucun fichier image reçu.');
      mime = file.type;
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const body = await request.json().catch(() => null) as { image?: string } | null;
      const dataUrl = body?.image ?? '';
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
      if (!match) throw new AppError(400, 'Image invalide : format JPG, PNG ou WebP attendu.');
      mime = match[1];
      buffer = Buffer.from(match[2], 'base64');
    }
    if (!MIME_EXT[mime]) throw new AppError(400, 'Format d’image non supporté (JPG, PNG ou WebP).');
    await saveAvatar(session.user.id, buffer, mime);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message.includes('trop lourde')) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    throw error;
  }
}

export async function DELETE() {
  const session = await requireSession();
  await deleteAvatar(session.user.id);
  return NextResponse.json({ ok: true });
}
