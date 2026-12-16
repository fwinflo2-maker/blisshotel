import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope, roomAssignmentWhere } from '@/server/auth';
import { AppError, assertOwnCashSession } from '@/server/policy';
import { db } from '@/server/db';
import { notifyReceptionStaff } from '@/server/reception';
import { REFERRAL_COMMISSION_XAF } from '@/features/reception/domain';
import { commissionKey } from '@/server/reservation-edit';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const schema = z.object({
  recipientName: z.string().trim().min(2).max(70),
  recipientPhone: z.string().trim().min(6).max(25),
});

/**
 * Verse la commission apporteur d'une réservation sans réécrire le séjour.
 * La facture et les règlements client restent intacts : la commission est une
 * sortie de la caisse ouverte de l'utilisateur, au même format que la saisie
 * initiale ou groupée.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Indiquez le nom et le téléphone de la personne qui a apporté le client.' }, { status: 400 });
    }
    const scope = await authorizedScope('payments.collect');
    const { id } = await params;
    const amount = new Prisma.Decimal(REFERRAL_COMMISSION_XAF);

    await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Reservation WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Réservation introuvable.');
      const reservation = await tx.reservation.findFirst({
        where: {
          id,
          stayType: 'OVERNIGHT',
          status: { not: 'CANCELLED' },
          salesAgentName: null,
          roomId: { not: null },
          room: { is: roomAssignmentWhere(scope) },
        },
        select: {
          id: true,
          reference: true,
          folio: { select: { invoice: { select: { number: true } } } },
        },
      });
      if (!reservation) throw new AppError(409, 'Cette réservation ne peut pas recevoir de commission en caisse.');

      const existing = await tx.payment.findFirst({
        where: {
          OR: [
            { idempotencyKey: { in: [commissionKey(reservation.id), `HIST-COMMISSION-${reservation.id}`] } },
            { reference: reservation.reference, amount: { lt: 0 }, description: { startsWith: 'Commission réservation' } },
          ],
        },
        select: { id: true },
      });
      if (existing) throw new AppError(409, 'La commission de cette réservation a déjà été versée.');

      const open = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM CashSession
        WHERE userId = ${scope.userId}
          AND status = 'OPEN'
        ${forUpdateClause()}
      `;
      const session = open.length
        ? await tx.cashSession.findFirst({ where: { id: open[0].id, userId: scope.userId, status: 'OPEN' }, select: { id: true, userId: true } })
        : null;
      if (!session) throw new AppError(409, 'Ouvrez votre session de caisse avant de verser une commission.');
      assertOwnCashSession(scope, session);
      const cash = await tx.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } });
      if (!cash) throw new AppError(409, 'Le paiement en espèces n’est pas activé dans cet établissement.');

      await tx.payment.create({
        data: {
          cashSessionId: session.id,
          paymentMethodId: cash.id,
          receivedBy: scope.userId,
          idempotencyKey: commissionKey(reservation.id),
          amount: amount.neg(),
          description: `Commission réservation ${reservation.reference} · Bénéficiaire: ${parsed.data.recipientName} · Tél: ${parsed.data.recipientPhone}`,
          reference: reservation.reference,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_COMMISSION_CREATE',
          result: 'SUCCESS',
          targetId: reservation.id,
          details: {
            reference: reservation.reference,
            recipientName: parsed.data.recipientName,
            recipientPhone: parsed.data.recipientPhone,
            amount: amount.toFixed(2),
            invoiceNumber: reservation.folio?.invoice?.number ?? null,
          },
        },
      });
      await notifyReceptionStaff(tx, [], `Commission de ${amount.toFixed(2)} versée à ${parsed.data.recipientName} pour ${reservation.reference} par ${scope.name}.`, scope.userId);
    });

    return NextResponse.json({ ok: true, amount: amount.toFixed(2) }, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'La commission de cette réservation a déjà été versée.' }, { status: 409 });
    }
    throw error;
  }
}
