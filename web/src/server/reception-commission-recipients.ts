import { Prisma } from '@prisma/client';
import { db } from '@/server/db';

export async function receptionCommissionRecipients(from: Date, until: Date) {
  const commissionPrefix = 'Commission';
  const payments = await db.$queryRaw<Array<{ id: string; receivedBy: string; amount: Prisma.Decimal; description: string | null; reference: string | null; createdAt: Date }>>`
    SELECT id, receivedBy, amount, description, reference, createdAt
    FROM Payment
    WHERE createdAt >= ${from}
      AND createdAt < ${until}
      AND LEFT(description, CHAR_LENGTH(${commissionPrefix})) COLLATE utf8mb4_unicode_ci = ${commissionPrefix} COLLATE utf8mb4_unicode_ci
      AND amount < 0
    ORDER BY createdAt DESC
  `;
  const users = await db.user.findMany({ where: { id: { in: [...new Set(payments.map(({ receivedBy }) => receivedBy))] } }, select: { id: true, name: true } });
  const names = new Map(users.map(({ id, name }) => [id, name]));
  return payments.map((payment) => {
    const recipient = payment.description?.match(/Bénéficiaire: (.*?) · Tél: (.*)$/);
    return {
      id: payment.id,
      receptionist: names.get(payment.receivedBy) ?? 'Inconnu',
      beneficiaryName: recipient?.[1] ?? 'Bénéficiaire non renseigné',
      phone: recipient?.[2] ?? null,
      reservation: payment.reference ?? '—',
      amount: payment.amount.abs().toFixed(2),
      createdAt: payment.createdAt.toISOString(),
    };
  });
}
