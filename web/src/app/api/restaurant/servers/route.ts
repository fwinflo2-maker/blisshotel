import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';

export const instant = false;

const createSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(191),
  password: z.string().min(12).max(128),
});

function assertRestaurantManager(roleCode: string | undefined) {
  if (roleCode !== 'ACCOUNTANT' && roleCode !== 'OWNER') {
    throw new AppError(403, 'Seul le comptable peut gérer les comptes du personnel Bar & Restaurant.');
  }
}

export async function GET() {
  try {
    const scope = await authorizedScope('restaurant.menu.manage');
    assertRestaurantManager(scope.roleCode);
    const users = await db.user.findMany({
      where: { role: { is: { code: 'BAR_SERVER' } } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true, active: true, createdAt: true },
    });
    return NextResponse.json({ users });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const scope = await authorizedScope('restaurant.menu.manage');
    assertRestaurantManager(scope.roleCode);
    const parsed = createSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Indiquez un nom, une adresse e-mail et un mot de passe de 12 caractères minimum.' }, { status: 400 });
    }

    const { name, password } = parsed.data;
    const email = parsed.data.email.toLowerCase();
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
      return NextResponse.json({ error: 'Un compte utilise déjà cette adresse e-mail.' }, { status: 409 });
    }
    const role = await db.role.findFirst({ where: { code: 'BAR_SERVER' }, select: { id: true } });
    if (!role) throw new AppError(503, 'Le rôle Caissier(ère) Bar-Restaurant n’est pas configuré.');

    const bcrypt = await import('bcryptjs');
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { name, email, passwordHash, roleId: role.id, active: true },
        select: { id: true, name: true, email: true, active: true, createdAt: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RESTAURANT_SERVER_CREATE',
          result: 'SUCCESS',
          targetId: created.id,
          details: { email: created.email },
        },
      });
      return created;
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

const updateSchema = z.object({
  id: z.string().min(1),
  active: z.boolean().optional(),
  password: z.string().min(12).max(128).optional(),
}).refine((value) => value.active !== undefined || value.password !== undefined);

export async function PATCH(request: Request) {
  try {
    const scope = await authorizedScope('restaurant.menu.manage');
    assertRestaurantManager(scope.roleCode);
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Demande invalide : mot de passe de 12 caractères minimum.' }, { status: 400 });
    const { id, active, password } = parsed.data;
    const target = await db.user.findFirst({ where: { id, role: { is: { code: 'BAR_SERVER' } } }, select: { id: true, email: true } });
    if (!target) return NextResponse.json({ error: 'Compte caissier(ère) introuvable.' }, { status: 404 });
    const passwordHash = password ? await (await import('bcryptjs')).hash(password, 12) : undefined;
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { ...(active !== undefined ? { active } : {}), ...(passwordHash ? { passwordHash } : {}) } });
      if (active === false || passwordHash) await tx.session.deleteMany({ where: { userId: id } });
      await tx.auditLog.create({ data: { actorId: scope.userId, action: passwordHash ? 'RESTAURANT_SERVER_PASSWORD_RESET' : active ? 'RESTAURANT_SERVER_ACTIVATE' : 'RESTAURANT_SERVER_DEACTIVATE', result: 'SUCCESS', targetId: id, details: { email: target.email } } });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
