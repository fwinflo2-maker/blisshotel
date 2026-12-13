import { NextResponse } from 'next/server';
import { db } from '@/server/db';
import { requirePlatform } from '@/server/auth';
import { AppError } from '@/server/policy';
import { isPriorPayment } from '@/features/reception/prior-payment';

export const instant = false;

/** Suppression, réservée au Super Admin, d'un encaissement « réservation antérieure ». */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePlatform();
    const { id } = await params;

    await db.$transaction(async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id, folioId: null, restaurantOrderId: null },
        select: { amount: true, description: true, clientId: true, cashSessionId: true, receivedBy: true },
      });
      if (!payment || !isPriorPayment(payment)) throw new AppError(404, 'Encaissement introuvable.');

      await tx.payment.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'PLATFORM_PRIOR_PAYMENT_DELETE',
          result: 'SUCCESS',
          targetId: id,
          details: { ...payment, amount: payment.amount.toFixed(2) },
        },
      });
    });

    return NextResponse.json({ deleted: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
