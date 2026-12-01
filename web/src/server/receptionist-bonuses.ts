import { Prisma } from '@prisma/client';
import { db } from '@/server/db';
import { nightlyRatePolicy, receptionistBonusEntitlement as calculateEntitlement, receptionistBonusForRate as calculateReceptionistBonus } from '@/features/reception/domain';

export function receptionistBonusForRate(rate: Prisma.Decimal | number | string) {
  return new Prisma.Decimal(calculateReceptionistBonus(rate.toString()));
}

export function receptionistBonusEntitlement(rate: Prisma.Decimal | number | string, authorizedMaximum: string | number | null | undefined) {
  return new Prisma.Decimal(calculateEntitlement(rate.toString(), authorizedMaximum));
}

function roomPolicyMaximum(room: { nightlyRateMin: Prisma.Decimal | null; nightlyRateMax: Prisma.Decimal | null; category: { nightlyRate: Prisma.Decimal } } | null) {
  if (!room) return null;
  return nightlyRatePolicy(
    (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2),
    (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2),
  ).maximum;
}

export async function receptionistBonusSummary(from?: Date, until?: Date) {
  const reservations = await db.reservation.findMany({
    where: {
      roomId: { not: null }, stayType: 'OVERNIGHT', status: { not: 'CANCELLED' },
      receptionistBonusEligible: true,
      ...(from && until ? { createdAt: { gte: from, lt: until } } : {}),
    },
    select: {
      createdBy: true,
      createdByName: true,
      nightlyRate: true,
      room: { select: { nightlyRateMin: true, nightlyRateMax: true, category: { select: { nightlyRate: true } } } },
    },
  });
  const bonusPrefix = 'Bonus reception';
  const dateFilter = from && until ? Prisma.sql`AND createdAt >= ${from} AND createdAt < ${until}` : Prisma.empty;
  const bonusPayments = await db.$queryRaw<Array<{ receivedBy: string; amount: Prisma.Decimal }>>`
    SELECT receivedBy, amount
    FROM Payment
    WHERE LEFT(description, CHAR_LENGTH(${bonusPrefix})) COLLATE utf8mb4_unicode_ci = ${bonusPrefix} COLLATE utf8mb4_unicode_ci
      AND amount < 0
      ${dateFilter}
  `;
  const userIds = [...new Set([...reservations.map(({ createdBy }) => createdBy), ...bonusPayments.map(({ receivedBy }) => receivedBy)])];
  const users = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true },
  });
  const names = new Map(users.map(({ id, name }) => [id, name]));
  const byReceptionist = new Map<string, { id: string; name: string; earned: Prisma.Decimal; paid: Prisma.Decimal; count: number; paidCount: number }>();
  for (const reservation of reservations) {
    const bonus = calculateEntitlement(reservation.nightlyRate.toString(), roomPolicyMaximum(reservation.room));
    if (bonus === 0) continue;
    const name = names.get(reservation.createdBy) ?? reservation.createdByName ?? 'Compte supprimé';
    const row = byReceptionist.get(reservation.createdBy) ?? { id: reservation.createdBy, name, earned: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), count: 0, paidCount: 0 };
    row.earned = row.earned.add(bonus);
    row.count++;
    byReceptionist.set(reservation.createdBy, row);
  }
  for (const payment of bonusPayments) {
    const name = names.get(payment.receivedBy) ?? 'Compte supprimé';
    const row = byReceptionist.get(payment.receivedBy) ?? { id: payment.receivedBy, name, earned: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), count: 0, paidCount: 0 };
    row.paid = row.paid.add(payment.amount.abs());
    row.paidCount++;
    byReceptionist.set(payment.receivedBy, row);
  }
  const total = [...byReceptionist.values()].reduce((sum, row) => sum.add(row.earned), new Prisma.Decimal(0));
  const paidTotal = [...byReceptionist.values()].reduce((sum, row) => sum.add(row.paid), new Prisma.Decimal(0));
  const balanceTotal = [...byReceptionist.values()].reduce((sum, row) => sum.add(Prisma.Decimal.max(row.earned.sub(row.paid), 0)), new Prisma.Decimal(0));
  return {
    total: total.toFixed(2),
    paid: paidTotal.toFixed(2),
    paidCount: bonusPayments.length,
    balance: balanceTotal.toFixed(2),
    count: [...byReceptionist.values()].reduce((sum, row) => sum + row.count, 0),
    byReceptionist: [...byReceptionist.values()].map((row) => ({ id: row.id, name: row.name, earned: row.earned.toFixed(2), paid: row.paid.toFixed(2), balance: Prisma.Decimal.max(row.earned.sub(row.paid), 0).toFixed(2), count: row.count, paidCount: row.paidCount })),
  };
}
