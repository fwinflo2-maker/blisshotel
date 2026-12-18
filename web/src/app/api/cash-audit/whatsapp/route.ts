import JSZip from 'jszip';
import { NextResponse } from 'next/server';
import { requireSession } from '@/server/auth';
import { db } from '@/server/db';
import { AppError } from '@/server/policy';
import { analyzeCashReports, parseWhatsAppExport } from '@/features/whatsapp-cash-audit/domain';
import { permissionsWithEnabledFeatures } from '@/features/access/catalog';

export const instant = false;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
const PERMISSION = 'cash_audit.whatsapp';

type JsZipEntry = JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };

const baseName = (path: string) => path.split('/').pop() ?? path;

function decodeText(bytes: Uint8Array) {
  if (bytes.includes(0)) throw new AppError(400, 'Ce fichier n’est pas un export WhatsApp en texte.');
  const text = new TextDecoder('utf-8').decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Texte de l'export : le .txt tel quel, ou le premier « Discussion WhatsApp… .txt » du .zip. Rien n'est écrit sur disque. */
async function exportText(file: File) {
  const lower = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (lower.endsWith('.txt')) {
    if (bytes.length > MAX_TEXT_BYTES) throw new AppError(413, 'Le fichier est trop volumineux.');
    return decodeText(bytes);
  }
  if (!lower.endsWith('.zip')) throw new AppError(400, 'Déposez l’export WhatsApp au format .txt ou .zip.');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new AppError(400, 'Le fichier .zip est illisible.');
  }
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (entries.length > MAX_ZIP_ENTRIES) throw new AppError(400, 'Le fichier .zip contient trop d’éléments.');
  const entry = entries.find((item) => /^discussion whatsapp.*\.txt$/i.test(baseName(item.name))) as JsZipEntry | undefined;
  if (!entry) throw new AppError(400, 'Aucun fichier « Discussion WhatsApp … .txt » dans ce .zip.');
  const declaredSize = entry._data?.uncompressedSize;
  if (typeof declaredSize !== 'number' || declaredSize > MAX_TEXT_BYTES) throw new AppError(413, 'Le fichier texte du .zip est trop volumineux.');
  const text = await entry.async('uint8array');
  if (text.length > MAX_TEXT_BYTES) throw new AppError(413, 'Le fichier texte du .zip est trop volumineux.');
  return decodeText(text);
}

/** Propriétaire, Administrateur Hôtel autorisé, ou Super Administrateur. */
async function assertCashAuditAccess() {
  const session = await requireSession();
  const { user } = session;
  if (user.platformAdmin) return user;
  if (user.role?.code === 'OWNER') return user;
  if (user.role?.code === 'HOTEL_ADMIN') {
    const [delegated, disabled] = await Promise.all([
      db.userPermission.findFirst({ where: { userId: user.id, permissionCode: PERMISSION }, select: { permissionCode: true } }),
      db.platformFeature ? db.platformFeature.findMany({ where: { enabled: false }, select: { key: true } }) : Promise.resolve([]),
    ]);
    if (delegated && permissionsWithEnabledFeatures([PERMISSION], new Set(disabled.map((feature) => feature.key))).length) return user;
  }
  throw new AppError(403, 'Accès réservé au Propriétaire ou à un Administrateur Hôtel autorisé.');
}

export async function POST(request: Request) {
  try {
    const user = await assertCashAuditAccess();
    const url = new URL(request.url);
    const declaredLength = Number(request.headers.get('content-length') ?? 0);
    if (declaredLength > MAX_UPLOAD_BYTES + 64 * 1024) throw new AppError(413, 'Le fichier dépasse 5 Mo.');
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError(400, 'Envoi invalide : un fichier est attendu.');
    }
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) throw new AppError(400, 'Choisissez l’export WhatsApp à analyser.');
    if (file.size > MAX_UPLOAD_BYTES) throw new AppError(413, 'Le fichier dépasse 5 Mo.');

    const text = await exportText(file);
    const rooms = (await db.room.findMany({ select: { number: true } })).map((room) => room.number);
    const reports = parseWhatsAppExport(text, { rooms });
    if (!reports.length) throw new AppError(422, 'Aucun rapport de caisse (« Rapport du jj/mm/aaaa ») trouvé dans ce fichier.');
    const result = analyzeCashReports(reports);

    // Journal : qui, quel fichier, quelle période, combien d'anomalies. Jamais le contenu.
    await db.auditLog.create({
      data: {
        actorId: user.id,
        action: 'CASH_AUDIT_WHATSAPP_ANALYZE',
        result: 'SUCCESS',
        details: { fileName: file.name.slice(0, 200), from: result.period.from, to: result.period.to, reports: result.reports.length, anomalies: result.anomalies.length },
      },
    });

    const withDetails = url.searchParams.get('details') === '1';
    const payload = withDetails ? result : { ...result, reports: result.reports.map(({ rawText: _rawText, ...report }) => report) };
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
