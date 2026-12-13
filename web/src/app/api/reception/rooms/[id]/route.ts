import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const actionSchema = z.object({
  action: z.literal('make-available'),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Action de chambre invalide.' }, { status: 400 });
    const scope = await authorizedScope('rooms.release');
    const { id } = await params;

    const room = await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Room WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Chambre introuvable.');

      const before = await tx.room.findUnique({
        where: { id },
        include: { category: { select: { active: true } } },
      });
      if (!before || !before.active) throw new AppError(404, 'Chambre introuvable.');
      if (!before.category.active) throw new AppError(409, 'La catégorie de cette chambre n’est pas disponible.');
      if (before.status === 'OUT_OF_SERVICE' || before.technicalStatus !== 'OPERATIONAL') {
        throw new AppError(409, 'Cette chambre est hors service et ne peut pas être rendue disponible.');
      }

      const activeStay = await tx.stay.findFirst({
        where: { roomId: id, checkedOutAt: null },
        select: { id: true },
      });
      if (activeStay) throw new AppError(409, 'Cette chambre est encore occupée. Effectuez d’abord le check-out.');

      const updated = await tx.room.update({
        where: { id },
        data: { status: 'AVAILABLE', housekeepingStatus: 'CLEAN' },
        select: { id: true, number: true, status: true, housekeepingStatus: true },
      });
      const history: { dimension: string; previousStatus: string; nextStatus: string }[] = [];
      if (before.status !== updated.status) {
        history.push({ dimension: 'OCCUPATION', previousStatus: before.status, nextStatus: updated.status });
      }
      if (before.housekeepingStatus !== updated.housekeepingStatus) {
        history.push({ dimension: 'HOUSEKEEPING', previousStatus: before.housekeepingStatus, nextStatus: updated.housekeepingStatus });
      }
      if (history.length) {
        await tx.roomStatusHistory.createMany({
          data: history.map((item) => ({
            roomId: id,
            dimension: item.dimension,
            previousStatus: item.previousStatus,
            nextStatus: item.nextStatus,
            reason: 'Chambre rendue disponible par la réception dans le planning.',
            source: 'RECEPTION',
            actorId: scope.userId,
          })),
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_ROOM_MAKE_AVAILABLE',
          result: 'SUCCESS',
          targetId: id,
          details: { roomNumber: updated.number, previousStatus: before.status, status: updated.status },
        },
      });
      return updated;
    });

    return NextResponse.json({ ok: true, room });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
