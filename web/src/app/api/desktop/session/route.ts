import { NextResponse } from 'next/server';
import { requireSession, scopeFor } from '@/server/auth';
import { AppError } from '@/server/policy';

export const instant = false;

export async function GET() {
  try {
    const session = await requireSession();
    const scope = session.user.platformAdmin
      ? {
          userId: session.user.id,
          name: session.user.name,
          roleCode: 'SUPER_ADMIN',
          permissions: ['platform.manage'],
        }
      : await scopeFor();
    return NextResponse.json({
      user: {
        id: scope.userId,
        name: scope.name,
        roleCode: scope.roleCode ?? null,
      },
      permissions: scope.permissions,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
