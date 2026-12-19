import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError, assertOwnCashSession } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { convertToXaf } from '@/server/currency';
import { forUpdateClause } from '@/server/sql-compat';
import { calculateCashDrawer, cashExpensePrefix } from '@/features/shift-reports/domain';

export const instant = false;

const schema = z.object({
  description: z.string().trim().min(2).max(150),
  amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  paymentMethodId: z.string().min(1),
});

/**
 * Enregistre une dépense sur la session de caisse ouverte et la débite tout de suite :
 * une sortie négative, au même format que les commissions, que le solde, le rapport
 * de clôture et les tableaux de direction comptent sans changement.
 */
export async function POST(request: Request) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Indiquez la désignation, un montant supérieur à zéro et le moyen de paiement.' }, { status: 400 });
    const input = parsed.data;
    const scope = await authorizedScope('cash_sessions.close_own');
    const configuration = await hotelConfiguration();
    const amount = await convertToXaf(input.amount, configuration.currency);
    if (!amount.gt(0)) return NextResponse.json({ error: 'La dépense doit être supérieure à zéro.' }, { status: 400 });

    const created = await db.$transaction(async (tx) => {
      // La session verrouillée sérialise les saisies rapprochées d'une même caisse.
      const open = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM CashSession
        WHERE userId = ${scope.userId}
          AND status = 'OPEN'
        ${forUpdateClause()}
      `;
      const session = open.length
        ? await tx.cashSession.findFirst({
          where: { id: open[0].id, userId: scope.userId, status: 'OPEN' },
          include: { payments: { include: { paymentMethod: { select: { code: true } } } } },
        })
        : null;
      if (!session) throw new AppError(409, 'Ouvrez votre session de caisse avant d’enregistrer une dépense.');
      assertOwnCashSession(scope, session);
      const method = await tx.paymentMethod.findFirst({ where: { id: input.paymentMethodId, active: true }, select: { id: true, code: true } });
      if (!method) throw new AppError(400, 'Ce moyen de paiement est inactif ou invalide.');

      const drawer = calculateCashDrawer(
        session.openingAmount.toFixed(2),
        session.payments.map((payment) => ({ amount: payment.amount.toFixed(2), paymentMethodCode: payment.paymentMethod.code })),
        [{ amount: amount.toFixed(2), paymentMethodCode: method.code }],
      );
      if (!drawer.canCoverExpenses) throw new AppError(409, 'Cette dépense dépasse les espèces disponibles dans votre caisse.');

      const payment = await tx.payment.create({
        data: {
          cashSessionId: session.id,
          paymentMethodId: method.id,
          receivedBy: scope.userId,
          idempotencyKey: `EXPENSE-${crypto.randomUUID()}`,
          amount: amount.neg(),
          inputAmount: new Prisma.Decimal(input.amount).neg(),
          inputCurrency: configuration.currency,
          description: `${cashExpensePrefix} · ${input.description}`,
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_CASH_EXPENSE',
          result: 'SUCCESS',
          targetId: session.id,
          details: { paymentId: payment.id, description: input.description, amount: amount.toFixed(2), paymentMethodId: method.id },
        },
      });
      return { id: payment.id, expectedCash: drawer.expectedCash };
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
