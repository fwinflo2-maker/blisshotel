import type { Prisma } from '@prisma/client';
import { db } from '@/server/db';
import { folioTotals } from '@/server/reception';

export type UnpaidCheckout = {
  id: string;
  reference: string;
  client: string;
  room: string | null;
  checkedOutAt: string;
  receptionist: string;
  justification: string;
  balance: string;
};

/**
 * Départs enregistrés avec un solde restant, avec le justificatif du réceptionniste.
 * La mention reste tant que le folio présente encore un solde (le solde est relu en direct).
 */
export async function unpaidCheckouts(reservationFilter: Prisma.ReservationWhereInput = {}): Promise<UnpaidCheckout[]> {
  const logs = await db.auditLog.findMany({
    where: { action: 'RECEPTION_STAY_CHECK_OUT', result: 'SUCCESS', targetId: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { targetId: true, createdAt: true, details: true },
  });
  const flagged = logs.flatMap((log) => {
    const details = log.details as Record<string, unknown> | null;
    if (!log.targetId || !details || typeof details.unpaidJustification !== 'string') return [];
    return [{
      id: log.targetId,
      at: log.createdAt,
      justification: details.unpaidJustification,
      receptionist: typeof details.receptionist === 'string' ? details.receptionist : 'Réception',
    }];
  });
  if (!flagged.length) return [];
  const reservations = await db.reservation.findMany({
    where: { AND: [reservationFilter, { id: { in: flagged.map((item) => item.id) } }] },
    select: {
      id: true, reference: true,
      client: { select: { name: true } }, room: { select: { number: true } },
      folio: { select: { lines: { select: { amount: true } }, payments: { select: { amount: true } } } },
    },
  });
  const byId = new Map(reservations.map((reservation) => [reservation.id, reservation]));
  return flagged.flatMap((item) => {
    const reservation = byId.get(item.id);
    if (!reservation?.folio) return [];
    const { balance } = folioTotals(reservation.folio);
    if (!balance.gt(0)) return [];
    return [{
      id: reservation.id,
      reference: reservation.reference,
      client: reservation.client.name,
      room: reservation.room?.number ?? null,
      checkedOutAt: item.at.toISOString(),
      receptionist: item.receptionist,
      justification: item.justification,
      balance: balance.toFixed(2),
    }];
  });
}
