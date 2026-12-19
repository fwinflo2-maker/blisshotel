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

/** Charge la dépense à corriger : de la session ouverte du réceptionniste, et seulement tant qu'elle n'est pas clôturée. */
async function loadOwnExpense(tx: Prisma.TransactionClient, userId: string, id: string) {
  const open = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM CashSession
    WHERE userId = ${userId}
      AND status = 'OPEN'
    ${forUpdateClause()}
  `;
  const session = open.length
    ? await tx.cashSession.findFirst({
      where: { id: open[0].id, userId, status: 'OPEN' },
      include: { payments: { include: { paymentMethod: { select: { code: true } } } } },
    })
    : null;
  if (!session) throw new AppError(409, 'Cette dépense appartient à une session clôturée : elle n’est plus modifiable.');
  const expense = session.payments.find((payment) => payment.id === id && payment.amount.lt(0) && payment.description?.startsWith(cashExpensePrefix));
  if (!expense) throw new AppError(404, 'Dépense introuvable dans votre session ouverte.');
  return { session, expense };
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Indiquez la désignation, un montant supérieur à zéro et le moyen de paiement.' }, { status: 400 });
    const input = parsed.data;
    const scope = await authorizedScope('cash_sessions.close_own');
    const configuration = await hotelConfiguration();
    const amount = await convertToXaf(input.amount, configuration.currency);
    if (!amount.gt(0)) return NextResponse.json({ error: 'La dépense doit être supérieure à zéro.' }, { status: 400 });

    await db.$transaction(async (tx) => {
      const { session, expense } = await loadOwnExpense(tx, scope.userId, id);
      assertOwnCashSession(scope, session);
      const method = await tx.paymentMethod.findFirst({ where: { id: input.paymentMethodId, active: true }, select: { id: true, code: true } });
      if (!method) throw new AppError(400, 'Ce moyen de paiement est inactif ou invalide.');
      const drawer = calculateCashDrawer(
        session.openingAmount.toFixed(2),
        session.payments.filter((payment) => payment.id !== expense.id).map((payment) => ({ amount: payment.amount.toFixed(2), paymentMethodCode: payment.paymentMethod.code })),
        [{ amount: amount.toFixed(2), paymentMethodCode: method.code }],
      );
      if (!drawer.canCoverExpenses) throw new AppError(409, 'Cette dépense dépasse les espèces disponibles dans votre caisse.');
      await tx.payment.update({
        where: { id: expense.id },
        data: {
          paymentMethodId: method.id,
          amount: amount.neg(),
          inputAmount: new Prisma.Decimal(input.amount).neg(),
          inputCurrency: configuration.currency,
          description: `${cashExpensePrefix} · ${input.description}`,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_CASH_EXPENSE_UPDATE',
          result: 'SUCCESS',
          targetId: session.id,
          details: {
            paymentId: expense.id,
            before: { description: expense.description, amount: expense.amount.abs().toFixed(2), paymentMethodId: expense.paymentMethodId },
            after: { description: input.description, amount: amount.toFixed(2), paymentMethodId: method.id },
          },
        },
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const scope = await authorizedScope('cash_sessions.close_own');
    await db.$transaction(async (tx) => {
      const { session, expense } = await loadOwnExpense(tx, scope.userId, id);
      assertOwnCashSession(scope, session);
      await tx.payment.delete({ where: { id: expense.id } });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_CASH_EXPENSE_DELETE',
          result: 'SUCCESS',
          targetId: session.id,
          details: { paymentId: expense.id, description: expense.description, amount: expense.amount.abs().toFixed(2), paymentMethodId: expense.paymentMethodId },
        },
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
