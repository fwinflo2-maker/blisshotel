import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { db } from '@/server/db';
import { folioTotals, notifyReceptionStaff } from '@/server/reception';
import { forUpdateClause } from '@/server/sql-compat';

/** Émet la facture d'un folio qui n'en a pas encore, au nom du client. */
export async function issueStayInvoice(
  tx: Prisma.TransactionClient,
  input: { folioId: string; total: Prisma.Decimal; payerName: string; cashierName: string; actorId: string | null },
) {
  const number = `BH-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
  const invoice = await tx.invoice.create({
    data: { folioId: input.folioId, number, payerName: input.payerName, cashierName: input.cashierName, currency: 'XAF', totalAmount: input.total },
  });
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      action: 'RECEPTION_INVOICE_ISSUE',
      result: 'SUCCESS',
      targetId: invoice.id,
      details: { folioId: input.folioId, number, payerName: input.payerName, currency: 'XAF', totalAmount: input.total.toFixed(2) },
    },
  });
  return invoice;
}

async function closeSiesta(reservationId: string) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Reservation WHERE id = ${reservationId} ${forUpdateClause()}`;
    const reservation = await tx.reservation.findFirst({
      where: { id: reservationId },
      include: { client: { select: { name: true } }, room: { select: { number: true } }, stay: true },
    });
    const now = new Date();
    const stay = reservation?.stay;
    // Relu sous verrou : un départ manuel ou une prolongation a pu passer entre-temps.
    if (!reservation || reservation.status !== 'CHECKED_IN' || reservation.stayType !== 'SIESTA'
      || !stay || stay.checkedOutAt || !stay.expectedCheckOutAt || stay.expectedCheckOutAt > now) return;

    await tx.$queryRaw`SELECT id FROM Folio WHERE reservationId = ${reservationId} ${forUpdateClause()}`;
    const folio = await tx.folio.findFirst({
      where: { reservationId },
      include: { lines: { select: { amount: true } }, payments: { select: { amount: true } }, invoice: true },
    });
    const totals = folio ? folioTotals(folio) : null;
    // La facture n'est pas émise ici : la réception doit le faire, le folio reste ouvert jusque-là.
    const invoiceDue = Boolean(folio && !folio.invoice && totals?.billed.gt(0));
    const departure = stay.expectedCheckOutAt;
    await tx.stay.update({ where: { id: stay.id }, data: { checkedOutAt: departure, checkOutRecordedAt: now } });
    await tx.reservation.update({ where: { id: reservationId }, data: { status: 'CHECKED_OUT', checkedOutAt: departure } });
    // Personne n'a vu partir le client : la chambre reste bloquée jusqu'à vérification par la réception.
    await tx.room.update({ where: { id: stay.roomId }, data: { status: 'DIRTY', housekeepingStatus: 'TO_INSPECT' } });
    if (folio && !invoiceDue) await tx.folio.update({ where: { id: folio.id }, data: { status: 'CLOSED', closedAt: now } });

    const balance = totals?.balance.toFixed(2) ?? '0.00';
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: 'RECEPTION_STAY_CHECK_OUT',
        result: 'SUCCESS',
        targetId: reservationId,
        details: { before: 'CHECKED_IN', after: 'CHECKED_OUT', automatic: true, balance, invoiceDue },
      },
    });
    const receptionists = await tx.user.findMany({ where: { active: true, role: { is: { code: 'RECEPTIONIST' } } }, select: { id: true } });
    const room = reservation.room?.number ?? '';
    await notifyReceptionStaff(
      tx,
      [reservation.createdBy, stay.checkedInBy, ...receptionists.map((user) => user.id)],
      `${invoiceDue ? `FACTURE À ÉMETTRE · chambre ${room} · ${reservation.reference}. ` : ''}Sieste de ${reservation.client.name} terminée : départ enregistré automatiquement. Vérifiez la chambre ${room} avant de la rendre disponible.${totals?.balance.gt(0) ? ` Solde à encaisser : ${balance} XAF.` : ''}`,
    );
  });
}

let running: Promise<void> | null = null;

async function sweep() {
  const overdue = await db.stay.findMany({
    where: {
      checkedOutAt: null,
      expectedCheckOutAt: { lte: new Date() },
      reservation: { is: { stayType: 'SIESTA', status: 'CHECKED_IN' } },
    },
    select: { reservationId: true },
  });
  if (!overdue.length) return;
  // Un séjour réactivé par la réception reste ouvert : il se clôture à la main.
  const reactivated = new Set((await db.auditLog.findMany({
    where: { action: 'RECEPTION_STAY_REACTIVATE', result: 'SUCCESS', targetId: { in: overdue.map((stay) => stay.reservationId) } },
    select: { targetId: true },
  })).map((entry) => entry.targetId));
  for (const { reservationId } of overdue) {
    if (reactivated.has(reservationId)) continue;
    await closeSiesta(reservationId).catch((error) => console.error('Clôture automatique de sieste impossible', reservationId, error));
  }
}

/** Clôture les siestes dont les 3 h 30 sont écoulées. Ne fait jamais échouer l'appelant. */
export function closeOverdueSiestas() {
  running ??= sweep()
    .catch((error) => console.error('Clôture automatique des siestes impossible', error))
    .finally(() => { running = null; });
  return running;
}
