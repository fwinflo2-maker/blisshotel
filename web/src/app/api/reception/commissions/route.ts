import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope, roomAssignmentWhere } from '@/server/auth';
import { AppError, assertOwnCashSession } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { notifyReceptionStaff } from '@/server/reception';
import { convertToXaf } from '@/server/currency';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const commissionPrefix = 'Commission réservation';
const ELIGIBLE_DAYS = 90;

const schema = z.object({
  recipientName: z.string().trim().min(2).max(70),
  recipientPhone: z.string().trim().min(6).max(25),
  items: z.array(z.object({
    reservationId: z.string().min(1),
    amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  })).min(1).max(50),
});

/** Références qui ont déjà une commission. Filtré en mémoire : pas de LIKE (voir prior-payment.ts). */
async function commissionedReferences(client: Prisma.TransactionClient, references: string[]) {
  const payments = await client.payment.findMany({
    where: { reference: { in: references }, amount: { lt: 0 } },
    select: { reference: true, description: true },
  });
  return new Set(payments.filter((payment) => payment.description?.startsWith(commissionPrefix)).map((payment) => payment.reference));
}

/** Nuitées récentes sans commission, proposées dans le formulaire groupé. */
export async function GET() {
  try {
    const scope = await authorizedScope('payments.collect');
    const reservations = await db.reservation.findMany({
      where: {
        stayType: 'OVERNIGHT',
        status: { not: 'CANCELLED' },
        salesAgentName: null,
        createdAt: { gte: new Date(Date.now() - ELIGIBLE_DAYS * 24 * 60 * 60 * 1000) },
        room: { is: roomAssignmentWhere(scope) },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        reference: true,
        checkInDate: true,
        checkOutDate: true,
        client: { select: { name: true } },
        room: { select: { number: true } },
      },
    });
    const paid = await commissionedReferences(db, reservations.map(({ reference }) => reference));
    return NextResponse.json({
      reservations: reservations.filter(({ reference }) => !paid.has(reference)).map((reservation) => ({
        id: reservation.id,
        reference: reservation.reference,
        client: reservation.client.name,
        room: reservation.room?.number ?? null,
        checkInDate: reservation.checkInDate.toISOString().slice(0, 10),
        checkOutDate: reservation.checkOutDate.toISOString().slice(0, 10),
      })),
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * Verse en une fois les commissions de plusieurs réservations à un même apporteur.
 * Une écriture par réservation, au même format que la commission individuelle :
 * les soldes, rapports de caisse et tableaux de direction les comptent sans changement.
 */
export async function POST(request: Request) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Indiquez l’apporteur (nom et téléphone), les réservations et les montants.' }, { status: 400 });
    const input = parsed.data;
    const scope = await authorizedScope('payments.collect');
    const configuration = await hotelConfiguration();
    const items = await Promise.all(input.items.map(async (item) => ({
      reservationId: item.reservationId,
      inputAmount: new Prisma.Decimal(item.amount),
      amount: await convertToXaf(item.amount, configuration.currency),
    })));
    if (items.some((item) => !item.amount.gt(0))) return NextResponse.json({ error: 'Chaque commission doit être supérieure à zéro.' }, { status: 400 });
    const ids = items.map((item) => item.reservationId);
    if (new Set(ids).size !== ids.length) return NextResponse.json({ error: 'Une réservation est sélectionnée deux fois.' }, { status: 400 });
    const total = items.reduce((sum, item) => sum.add(item.amount), new Prisma.Decimal(0));

    await db.$transaction(async (tx) => {
      // La session verrouillée sérialise les envois répétés d'une même caisse.
      const open = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM CashSession
        WHERE userId = ${scope.userId}
          AND status = 'OPEN'
        ${forUpdateClause()}
      `;
      const session = open.length ? await tx.cashSession.findFirst({ where: { id: open[0].id, userId: scope.userId, status: 'OPEN' }, select: { id: true, userId: true } }) : null;
      if (!session) throw new AppError(409, 'Ouvrez votre session de caisse avant de verser une commission.');
      assertOwnCashSession(scope, session);
      const cash = await tx.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } });
      if (!cash) throw new AppError(409, 'Le paiement en espèces n’est pas activé dans cet établissement.');

      const reservations = await tx.reservation.findMany({
        where: { id: { in: ids }, stayType: 'OVERNIGHT', status: { not: 'CANCELLED' }, salesAgentName: null, room: { is: roomAssignmentWhere(scope) } },
        select: { id: true, reference: true },
      });
      if (reservations.length !== ids.length) throw new AppError(409, 'Une réservation sélectionnée n’est plus disponible.');
      const paid = await commissionedReferences(tx, reservations.map(({ reference }) => reference));
      if (paid.size) throw new AppError(409, `Commission déjà versée pour ${[...paid].join(', ')}.`);
      const references = new Map(reservations.map(({ id, reference }) => [id, reference]));

      for (const item of items) {
        const reference = references.get(item.reservationId)!;
        await tx.payment.create({
          data: {
            cashSessionId: session.id,
            paymentMethodId: cash.id,
            receivedBy: scope.userId,
            // Même clé que la commission saisie à la réservation : jamais deux fois.
            idempotencyKey: `COMMISSION-${item.reservationId}`,
            amount: item.amount.neg(),
            inputAmount: item.inputAmount.neg(),
            inputCurrency: configuration.currency,
            description: `${commissionPrefix} ${reference} · Groupée · Bénéficiaire: ${input.recipientName} · Tél: ${input.recipientPhone}`,
            reference,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_COMMISSION_GROUPED',
          result: 'SUCCESS',
          targetId: session.id,
          details: {
            recipientName: input.recipientName,
            recipientPhone: input.recipientPhone,
            total: total.toFixed(2),
            reservations: items.map((item) => ({ reference: references.get(item.reservationId)!, amount: item.amount.toFixed(2) })),
          },
        },
      });
      await notifyReceptionStaff(tx, [], `Commission groupée de ${total.toFixed(2)} versée à ${input.recipientName} par ${scope.name} (${items.length} réservation(s)).`, scope.userId);
    });

    return NextResponse.json({ total: total.toFixed(2), count: items.length }, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Une de ces commissions a déjà été versée.' }, { status: 409 });
    }
    throw error;
  }
}
