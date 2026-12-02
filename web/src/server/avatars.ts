import 'server-only';

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const AVATAR_DIR = path.join(process.cwd(), 'data', 'avatars');
const MAX_BYTES = 2 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function files(userId: string) {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return {
    image: path.join(AVATAR_DIR, `${safe}.img`),
    meta: path.join(AVATAR_DIR, `${safe}.json`),
  };
}

export async function saveAvatar(userId: string, buffer: Buffer, mime: string) {
  if (!MIME_EXT[mime]) throw new Error('Format d’image non supporté (JPG, PNG ou WebP).');
  if (buffer.length === 0 || buffer.length > MAX_BYTES) throw new Error('Image trop lourde (2 Mo maximum).');
  await mkdir(AVATAR_DIR, { recursive: true });
  const { image, meta } = files(userId);
  await writeFile(image, buffer);
  await writeFile(meta, JSON.stringify({ mime, size: buffer.length, updatedAt: new Date().toISOString() }));
}

export async function getAvatar(userId: string): Promise<{ buffer: Buffer; mime: string } | null> {
  const { image, meta } = files(userId);
  try {
    const [buffer, rawMeta] = await Promise.all([readFile(image), readFile(meta, 'utf8')]);
    const parsed = JSON.parse(rawMeta) as { mime?: string };
    return { buffer, mime: MIME_EXT[parsed.mime ?? ''] ? parsed.mime! : 'image/jpeg' };
  } catch {
    return null;
  }
}

export async function deleteAvatar(userId: string) {
  const { image, meta } = files(userId);
  await Promise.all([rm(image, { force: true }), rm(meta, { force: true })]);
}
