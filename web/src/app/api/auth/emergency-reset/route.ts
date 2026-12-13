import bcrypt from 'bcryptjs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/server/db';

const schema = z.object({
  email: z.string().trim().email().max(191),
  code: z.string().min(1).max(256),
  password: z.string().min(12).max(128),
});

const invalidMessage = 'Code d’urgence ou adresse e-mail incorrect.';

const digest = (value: string) => createHash('sha256').update(value).digest();

// La fonction est désactivée tant que EMERGENCY_RESET_CODE n'est pas défini (16 caractères minimum).
function expectedCode() {
  const value = process.env.EMERGENCY_RESET_CODE;
  return value && value.length >= 16 ? value : null;
}

export async function POST(request: Request) {
  const expected = expectedCode();
  if (!expected) return NextResponse.json({ error: 'La réinitialisation d’urgence n’est pas activée sur ce serveur.' }, { status: 404 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Renseignez l’e-mail, le code d’urgence et un mot de passe d’au moins 12 caractères.' }, { status: 400 });

  const email = parsed.data.email.toLowerCase();
  const rateKey = digest(`emergency-reset:${email}`).toString('hex');
  const now = new Date();
  const limited = await db.rateLimit.findUnique({ where: { key: rateKey } });
  if (limited && limited.expiresAt > now && limited.attempts >= 5) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' }, { status: 429 });
  }

  const codeValid = timingSafeEqual(digest(parsed.data.code), digest(expected));
  const user = codeValid
    ? await db.user.findUnique({ where: { email }, select: { id: true, active: true } })
    : null;

  if (!codeValid || !user || !user.active) {
    await db.rateLimit.upsert({
      where: { key: rateKey },
      update: { attempts: { increment: 1 }, expiresAt: limited && limited.expiresAt > now ? limited.expiresAt : new Date(now.getTime() + 15 * 60 * 1000) },
      create: { key: rateKey, attempts: 1, expiresAt: new Date(now.getTime() + 15 * 60 * 1000) },
    });
    await db.auditLog.create({ data: { action: 'AUTH_EMERGENCY_RESET', result: 'FAILURE', details: { reason: 'invalid_code_or_account', email } } });
    return NextResponse.json({ error: invalidMessage }, { status: 401 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.resetToken.deleteMany({ where: { userId: user.id } });
    await tx.rateLimit.deleteMany({ where: { key: rateKey } });
    await tx.auditLog.create({
      data: { actorId: user.id, action: 'AUTH_EMERGENCY_RESET', result: 'SUCCESS', targetId: user.id, details: { completedAt: now.toISOString() } },
    });
  });

  return NextResponse.json({ ok: true });
}
