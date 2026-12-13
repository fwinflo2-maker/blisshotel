import { Prisma } from '@prisma/client';
import { folioTotals } from '@/server/reception';

export const shiftReportInclude = {
  user: { select: { id: true, name: true } },
  cashSession: {
    select: {
      id: true,
      openingAmount: true,
      expectedCash: true,
      countedAmount: true,
      variance: true,
    },
  },
  expenses: {
    orderBy: { createdAt: 'asc' },
    include: { paymentMethod: { select: { code: true, name: true } } },
  },
} satisfies Prisma.ReceptionShiftReportInclude;

type ShiftReservation = {
  reference: string;
  status: string;
  totalAmount: Prisma.Decimal;
  room: { number: string } | null;
  client: { id: string; name: string; createdByName: string | null; creator: { name: string } | null };
  folio: { lines: { amount: Prisma.Decimal }[]; payments: { amount: Prisma.Decimal }[] } | null;
};

/**
 * Clients réservés pendant le service. Le reste dû suit la facture complète (folio)
 * et les seuls paiements reçus : il est affiché à part et n'entre jamais en caisse.
 */
export function summarizeReservedClients(reservations: ShiftReservation[]) {
  const clients = new Map<string, { name: string; registeredBy: string; references: string[]; rooms: string[]; due: Prisma.Decimal }>();
  for (const reservation of reservations) {
    if (reservation.status === 'CANCELLED') continue;
    const due = reservation.folio ? folioTotals(reservation.folio).balance : reservation.totalAmount;
    const room = reservation.room?.number ?? 'Non attribuée';
    const existing = clients.get(reservation.client.id);
    if (existing) {
      existing.references.push(reservation.reference);
      existing.rooms.push(room);
      existing.due = existing.due.add(due);
    } else {
      clients.set(reservation.client.id, {
        name: reservation.client.name,
        registeredBy: reservation.client.createdByName ?? reservation.client.creator?.name ?? 'Non renseigné',
        references: [reservation.reference],
        rooms: [room],
        due,
      });
    }
  }
  const rows = [...clients.values()];
  return {
    reservationsCount: reservations.length,
    clientsCount: rows.length,
    paidClients: rows.filter((client) => client.due.isZero()).length,
    unpaidClients: rows.filter((client) => !client.due.isZero()).length,
    unpaidTotal: rows.reduce((sum, client) => sum.add(client.due), new Prisma.Decimal(0)).toFixed(2),
    clients: rows.map((client) => ({
      name: client.name,
      registeredBy: client.registeredBy,
      references: client.references,
      rooms: [...new Set(client.rooms)],
      paymentStatus: client.due.isZero() ? 'PAYE' : 'NON_PAYE',
      due: client.due.toFixed(2),
    })),
  };
}

type IncludedShiftReport = Prisma.ReceptionShiftReportGetPayload<{ include: typeof shiftReportInclude }>;

export function serializeShiftReport(report: IncludedShiftReport) {
  return {
    ...report,
    shiftDate: report.shiftDate.toISOString().slice(0, 10),
    startedAt: report.startedAt.toISOString(),
    endedAt: report.endedAt.toISOString(),
    createdAt: report.createdAt.toISOString(),
    cashSession: {
      ...report.cashSession,
      openingAmount: report.cashSession.openingAmount.toFixed(2),
      expectedCash: report.cashSession.expectedCash?.toFixed(2) ?? null,
      countedAmount: report.cashSession.countedAmount?.toFixed(2) ?? null,
      variance: report.cashSession.variance?.toFixed(2) ?? null,
    },
    expenses: report.expenses.map((expense) => ({
      ...expense,
      amount: expense.amount.toFixed(2),
      createdAt: expense.createdAt.toISOString(),
    })),
  };
}
