import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { receptionistBonusSummary } from '@/server/receptionist-bonuses';

export const instant = false;

const payoutSchema = z.object({
  userId: z.string().min(1),
  amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/).optional(),
  note: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(8).max(100).optional(),
});

/**
 * Versement d'un bonus logement au réceptionniste, décidé par la direction
 * (Propriétaire, Comptable ou Super Administrateur). Le mouvement est enregistré
 * comme une sortie de caisse sur la dernière session clôturée du réceptionniste
 * afin de ne pas impacter sa caisse ouverte, et tracé dans le journal d'audit.
 */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const roleCode = session.user.role?.code ?? '';
    if (!session.user.platformAdmin && !['OWNER', 'ACCOUNTANT'].includes(roleCode)) {
      throw new AppError(403, 'Le versement des bonus est réservé au Propriétaire, au Comptable ou au Super Administrateur.');
    }
    const parsed = payoutSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Versement de bonus invalide.' }, { status: 400 });
    const input = parsed.data;

    const [summary, recipient, cashMethod] = await Promise.all([
      receptionistBonusSummary(),
      db.user.findFirst({ where: { id: input.userId, active: true }, select: { id: true, name: true } }),
      db.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } }),
    ]);
    if (!recipient) throw new AppError(404, 'Réceptionniste introuvable.');
    if (!cashMethod) throw new AppError(409, 'Le moyen de paiement Espèces n’est pas configuré.');
    const row = summary.byReceptionist.find((entry) => entry.id === recipient.id);
    const balance = new Prisma.Decimal(row?.balance ?? '0');
    if (!balance.gt(0)) throw new AppError(409, 'Ce réceptionniste n’a aucun bonus en attente de versement.');
    const amount = input.amount ? new Prisma.Decimal(input.amount) : balance;
    if (!amount.gt(0) || amount.gt(balance)) {
      throw new AppError(400, `Le montant doit être compris entre 0 et le solde de ${balance.toFixed(2)} XAF.`);
    }

    const payment = await db.$transaction(async (tx) => {
      let cashSession = await tx.cashSession.findFirst({
        where: { userId: recipient.id, status: 'CLOSED' },
        orderBy: { closedAt: 'desc' },
        select: { id: true },
      });
      cashSession ??= await tx.cashSession.create({
        data: {
          userId: recipient.id,
          status: 'CLOSED',
          openingAmount: new Prisma.Decimal(0),
          countedAmount: new Prisma.Decimal(0),
          expectedCash: new Prisma.Decimal(0),
          variance: new Prisma.Decimal(0),
          openedAt: new Date(),
          closedAt: new Date(),
          shiftType: null,
        },
        select: { id: true },
      });
      const created = await tx.payment.create({
        data: {
          cashSessionId: cashSession.id,
          paymentMethodId: cashMethod.id,
          receivedBy: recipient.id,
          idempotencyKey: input.idempotencyKey ?? `BONUS-PAYOUT-${randomBytes(8).toString('hex').toUpperCase()}`,
          amount: amount.neg(),
          description: `Bonus reception versement | Destinataire: ${recipient.name} | Verse par: ${session.user.name}${input.note ? ` | Note: ${input.note}` : ''}`.slice(0, 200),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: session.user.id,
          action: 'RECEPTIONIST_BONUS_PAYOUT',
          result: 'SUCCESS',
          targetId: created.id,
          details: {
            receptionistId: recipient.id,
            receptionistName: recipient.name,
            amount: amount.toFixed(2),
            remainingBalanceEstimate: Prisma.Decimal.max(balance.sub(amount), 0).toFixed(2),
            note: input.note ?? null,
            cashSessionId: cashSession.id,
          },
        },
      });
      return created;
    });

    const updated = await receptionistBonusSummary();
    const updatedRow = updated.byReceptionist.find((entry) => entry.id === recipient.id);
    return NextResponse.json({ ok: true, paymentId: payment.id, balance: updatedRow?.balance ?? '0.00' });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Ce versement a déjà été enregistré.' }, { status: 409 });
    }
    throw error;
  }
}
