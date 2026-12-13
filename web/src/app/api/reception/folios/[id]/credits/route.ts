import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { folioTotals, notifyReceptionStaff } from '@/server/reception';
import { forUpdateClause } from '@/server/sql-compat';

import { isPriorPayment } from '@/features/reception/prior-payment';

export const instant = false;

const creditSchema = z.object({
  paymentIds: z.array(z.string().min(1)).min(1).max(50).optional(),
});

/**
 * Impute les avoirs clients (paiements encaissés hors folio) sur le solde
 * d'un folio. Les avoirs sont consommés du plus ancien au plus récent,
 * dans la limite du solde restant ; un avoir plus gros que le solde est
 * scindé pour ne jamais faire passer le folio en négatif.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = creditSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: 'Demande d’imputation invalide.' }, { status: 400 });
    const scope = await authorizedScope('payments.collect');
    const { id } = await params;

    const result = await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Folio WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Folio introuvable.');
      const folio = await tx.folio.findFirst({
        where: { id },
        include: {
          lines: { select: { amount: true } },
          payments: { select: { amount: true } },
          invoice: { select: { id: true, number: true } },
          reservation: { select: { reference: true, clientId: true, createdBy: true } },
        },
      });
      if (!folio?.reservation) throw new AppError(404, 'Folio introuvable.');
      if (folio.status !== 'OPEN' && !(folio.status === 'CLOSED' && folio.invoice)) {
        throw new AppError(409, 'Ce folio ne peut plus recevoir d’imputation.');
      }
      const totals = folioTotals(folio);
      if (!totals.balance.gt(0)) throw new AppError(409, 'Le solde de ce folio est déjà réglé.');

      const requestedIds = parsed.data.paymentIds;
      const credits = (await tx.payment.findMany({
        where: {
          clientId: folio.reservation.clientId,
          folioId: null,
          restaurantOrderId: null,
          amount: { gt: 0 },
          ...(requestedIds ? { id: { in: requestedIds } } : {}),
        },
        orderBy: { createdAt: 'asc' },
      })).filter((payment) => !isPriorPayment(payment));
      if (requestedIds && credits.length !== new Set(requestedIds).size) {
        throw new AppError(400, 'Un ou plusieurs avoirs sont introuvables ou déjà imputés.');
      }
      if (!credits.length) throw new AppError(409, 'Aucun avoir disponible pour ce client.');

      let remaining = totals.balance;
      let allocatedTotal = new Prisma.Decimal(0);
      const applied: { id: string; amount: string; split: boolean }[] = [];

      for (const credit of credits) {
        if (!remaining.gt(0)) break;
        const share = Prisma.Decimal.min(credit.amount, remaining);
        if (share.equals(credit.amount)) {
          await tx.payment.update({ where: { id: credit.id }, data: { folioId: folio.id } });
          applied.push({ id: credit.id, amount: share.toFixed(2), split: false });
        } else {
          const rest = credit.amount.sub(share);
          await tx.payment.update({ where: { id: credit.id }, data: { amount: rest } });
          await tx.payment.create({
            data: {
              folioId: folio.id,
              clientId: credit.clientId,
              cashSessionId: credit.cashSessionId,
              paymentMethodId: credit.paymentMethodId,
              receivedBy: credit.receivedBy,
              idempotencyKey: `ALLOC-${folio.id}-${credit.id}`.slice(0, 100),
              amount: share,
              description: credit.description,
              reference: credit.reference,
            },
          });
          applied.push({ id: credit.id, amount: share.toFixed(2), split: true });
        }
        remaining = remaining.sub(share);
        allocatedTotal = allocatedTotal.add(share);
      }

      if (!applied.length || !allocatedTotal.gt(0)) {
        throw new AppError(409, 'Aucun avoir disponible pour ce client.');
      }

      const newPaid = totals.paid.add(allocatedTotal);
      const newBalance = Prisma.Decimal.max(totals.billed.sub(newPaid), new Prisma.Decimal(0));

      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_FOLIO_CREDIT_ALLOCATE',
          result: 'SUCCESS',
          targetId: folio.id,
          details: {
            folioId: folio.id,
            reservationReference: folio.reservation.reference,
            invoiceNumber: folio.invoice?.number ?? null,
            allocatedAmount: allocatedTotal.toFixed(2),
            payments: applied,
          },
        },
      });
      await notifyReceptionStaff(
        tx,
        [folio.reservation.createdBy],
        `Avoir(s) client de ${allocatedTotal.toFixed(2)} imputé(s) sur la réservation ${folio.reservation.reference} par ${scope.name}.`,
        scope.userId,
      );

      return {
        allocatedAmount: allocatedTotal.toFixed(2),
        billed: totals.billed.toFixed(2),
        paid: newPaid.toFixed(2),
        balance: newBalance.toFixed(2),
      };
    });

    return NextResponse.json({ allocation: result });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Cette imputation a déjà été enregistrée.' }, { status: 409 });
    }
    throw error;
  }
}
