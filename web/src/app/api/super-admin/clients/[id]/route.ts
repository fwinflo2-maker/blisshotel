import { NextResponse } from 'next/server';
import { db } from '@/server/db';
import { requirePlatform } from '@/server/auth';
import { AppError } from '@/server/policy';

export const instant = false;

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatform();
    const { id } = await params;

    const result = await db.$transaction(async (tx) => {
      const client = await tx.client.findUnique({
        where: { id },
        select: { id: true, name: true, createdByName: true },
      });
      if (!client) throw new AppError(404, 'Client introuvable.');

      const reservations = await tx.reservation.findMany({
        where: { clientId: id },
        select: { id: true },
      });
      const reservationIds = reservations.map((reservation) => reservation.id);

      const folios = reservationIds.length
        ? await tx.folio.findMany({
          where: { reservationId: { in: reservationIds } },
          select: { id: true, lines: { select: { restaurantOrderId: true } } },
        })
        : [];
      const folioIds = folios.map((folio) => folio.id);
      const linkedOrderIds = folios.flatMap((folio) =>
        folio.lines.map((line) => line.restaurantOrderId).filter((orderId): orderId is string => Boolean(orderId)));

      const orders = reservationIds.length || linkedOrderIds.length
        ? await tx.restaurantOrder.findMany({
          where: { OR: [{ reservationId: { in: reservationIds } }, { id: { in: linkedOrderIds } }] },
          select: { id: true },
        })
        : [];
      const orderIds = orders.map((order) => order.id);

      const counts = { reservations: reservationIds.length, folios: folioIds.length, orders: orderIds.length };

      const commissionKeys = reservationIds.flatMap((reservationId) => [
        `COMMISSION-${reservationId}`,
        `BONUS-${reservationId}`,
        `HIST-COMMISSION-${reservationId}`,
        `HIST-BONUS-${reservationId}`,
        `HIST-PAYMENT-${reservationId}`,
      ]);

      // Ordre de suppression imposé par les clés étrangères (Restrict d'abord).
      // Les commissions/bonus ne sont pas liés par FK : on les retrouve par idempotencyKey.
      await tx.payment.deleteMany({
        where: {
          OR: [
            { clientId: id },
            ...(folioIds.length ? [{ folioId: { in: folioIds } }] : []),
            ...(orderIds.length ? [{ restaurantOrderId: { in: orderIds } }] : []),
            ...(commissionKeys.length ? [{ idempotencyKey: { in: commissionKeys } }] : []),
          ],
        },
      });
      if (orderIds.length) {
        await tx.restaurantPayment.deleteMany({ where: { orderId: { in: orderIds } } });
      }
      if (folioIds.length) {
        await tx.folioLine.deleteMany({ where: { folioId: { in: folioIds } } });
        await tx.invoice.deleteMany({ where: { folioId: { in: folioIds } } });
        await tx.folio.deleteMany({ where: { id: { in: folioIds } } });
      }
      if (reservationIds.length) {
        await tx.stay.deleteMany({ where: { reservationId: { in: reservationIds } } });
        await tx.housekeepingTask.updateMany({
          where: { reservationId: { in: reservationIds } },
          data: { reservationId: null },
        });
      }
      if (orderIds.length) {
        await tx.restaurantOrder.deleteMany({ where: { id: { in: orderIds } } });
      }
      await tx.reservation.deleteMany({ where: { clientId: id } });
      await tx.client.delete({ where: { id } });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'PLATFORM_CLIENT_DELETE',
          result: 'SUCCESS',
          targetId: id,
          details: {
            clientName: client.name,
            createdByName: client.createdByName,
            ...counts,
          },
        },
      });

      return counts;
    });

    return NextResponse.json({ deleted: true, ...result });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
