import { Prisma } from '@prisma/client';

type Folio = { status: string; lines: { amount: Prisma.Decimal }[]; payments: { amount: Prisma.Decimal }[] };

/**
 * Folio à suivre en créance : ouvert, ou clôturé avec un reste dû (départ avec solde,
 * tarif revu après le départ). L'impayé reste ainsi visible comme dû.
 */
export function isReceivable(folio: Folio) {
  if (folio.status === 'OPEN') return true;
  const sum = (rows: { amount: Prisma.Decimal }[]) => rows.reduce((total, row) => total.add(row.amount), new Prisma.Decimal(0));
  return sum(folio.lines).gt(sum(folio.payments));
}
