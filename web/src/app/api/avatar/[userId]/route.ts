import { NextResponse } from 'next/server';
import { requireSession } from '@/server/auth';
import { getAvatar } from '@/server/avatars';

export const instant = false;

export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  await requireSession();
  const { userId } = await params;
  const avatar = await getAvatar(userId);
  if (!avatar) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(avatar.buffer), {
    headers: { 'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=300' },
  });
}
