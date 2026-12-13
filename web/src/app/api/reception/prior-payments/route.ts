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
import { priorPaymentDescription } from '@/features/reception/prior-payment';

export const instant = false;

const schema = z.object({
  clientName: z.string().trim().min(2).max(160),
  clientPhone: z.string().trim().max(40).optional(),
  roomId: z.string().min(1),
  details: z.string().trim().max(120).optional(),
  paymentMethodId: z.string().min(1),
  amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  reference: z.string().trim().max(100).optional(),
  idempotencyKey: z.string().min(16).max(100),
});

/** Chambres proposées dans le formulaire. */
export async function GET() {
  try {
    const scope = await authorizedScope('payments.collect');
    const rooms = await db.room.findMany({
      where: { active: true, ...roomAssignmentWhere(scope) },
      orderBy: [{ floor: 'asc' }, { number: 'asc' }],
      select: { id: true, number: true },
    });
    return NextResponse.json({ rooms });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** Encaisse dans la caisse ouverte une réservation faite avant le logiciel. */
export async function POST(request: Request) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Nom du client, chambre, montant ou moyen de paiement invalide.' }, { status: 400 });
    const input = parsed.data;
    const scope = await authorizedScope('payments.collect');
    const configuration = await hotelConfiguration();
    const inputAmount = new Prisma.Decimal(input.amount);
    const amount = await convertToXaf(inputAmount, configuration.currency);
    if (!amount.gt(0)) return NextResponse.json({ error: 'Le montant doit être supérieur à zéro.' }, { status: 400 });
    const room = await db.room.findFirst({ where: { id: input.roomId, active: true, ...roomAssignmentWhere(scope) }, select: { number: true } });
    if (!room) return NextResponse.json({ error: 'Choisissez la chambre de la réservation.' }, { status: 400 });
    const stay = [`Chambre ${room.number}`, input.details].filter(Boolean).join(' · ');
    const description = priorPaymentDescription(stay);

    const duplicate = await db.$transaction(async (tx) => {
      // La session verrouillée sérialise les envois répétés d'une même caisse.
      const open = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM CashSession
        WHERE userId = ${scope.userId}
          AND status = 'OPEN'
        ${forUpdateClause()}
      `;
      const prior = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { receivedBy: true, description: true, inputAmount: true } });
      if (prior) {
        if (prior.receivedBy !== scope.userId || prior.description !== description || !prior.inputAmount?.equals(inputAmount)) {
          throw new AppError(409, 'Cette clé de paiement a déjà été utilisée pour une autre opération.');
        }
        return true;
      }
      const session = open.length ? await tx.cashSession.findFirst({ where: { id: open[0].id, userId: scope.userId, status: 'OPEN' }, select: { id: true, userId: true } }) : null;
      if (!session) throw new AppError(409, 'Ouvrez votre session de caisse avant d’encaisser un paiement.');
      assertOwnCashSession(scope, session);
      const method = await tx.paymentMethod.findFirst({ where: { id: input.paymentMethodId, active: true }, select: { id: true, code: true, name: true } });
      if (!method) throw new AppError(400, 'Ce moyen de paiement n’est pas activé dans cet établissement.');

      // Fiche existante au même nom (et au même téléphone s'il est fourni), sinon création.
      const client = await tx.client.findFirst({ where: { name: input.clientName, ...(input.clientPhone ? { phone: input.clientPhone } : {}) }, select: { id: true, name: true } })
        ?? await tx.client.create({ data: { name: input.clientName, phone: input.clientPhone || null, createdBy: scope.userId, createdByName: scope.name }, select: { id: true, name: true } });

      const payment = await tx.payment.create({
        data: {
          clientId: client.id,
          cashSessionId: session.id,
          paymentMethodId: method.id,
          receivedBy: scope.userId,
          idempotencyKey: input.idempotencyKey,
          amount,
          inputAmount,
          inputCurrency: configuration.currency,
          description,
          reference: input.reference || null,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_PAYMENT_DIRECT',
          result: 'SUCCESS',
          targetId: payment.id,
          details: { priorReservation: true, roomNumber: room.number, clientId: client.id, amount: amount.toFixed(2), inputAmount: inputAmount.toFixed(2), inputCurrency: configuration.currency, method: method.code, description },
        },
      });
      await notifyReceptionStaff(tx, [], `Réservation antérieure : ${amount.toFixed(2)} (${method.name}) encaissé par ${scope.name} pour ${client.name} · ${stay}.`, scope.userId);
      return false;
    });

    return NextResponse.json({ duplicate }, { status: duplicate ? 200 : 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Ce paiement a déjà été enregistré.' }, { status: 409 });
    }
    throw error;
  }
}
