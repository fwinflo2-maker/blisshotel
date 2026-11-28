import { db } from '@/server/db';

export async function receptionCommissionRecipients(from: Date, until: Date) {
  const payments = await db.payment.findMany({
    where: { createdAt: { gte: from, lt: until }, description: { startsWith: 'Commission' }, amount: { lt: 0 } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, receivedBy: true, amount: true, description: true, reference: true, createdAt: true },
  });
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
