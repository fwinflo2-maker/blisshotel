import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { hotelManagementApi } from '@/server/platform-admin';
import { hotelDateKey, parseDateOnly, parseHotelDateTime } from '@/server/reception';

export const instant = false;

const querySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  receptionistId: z.string().optional(),
  tab: z.enum(['summary', 'clients', 'reservations', 'receipts', 'cash', 'reports', 'activity']).default('summary'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

const pageSize = 100;
const receptionActionPrefixes = ['RECEPTION_', 'RECEPTIONIST_ROOM_'] as const;
const shiftDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
};

function groupedCounts<T extends { _count: { id: number } }, K extends keyof T>(rows: T[], key: K) {
  return new Map(rows.flatMap((row) => {
    const id = row[key];
    return typeof id === 'string' ? [[id, row._count.id] as const] : [];
  }));
}

function groupedAmounts<
  T extends {
    _count: { id: number };
    _sum: { amount?: Prisma.Decimal | null; totalAmount?: Prisma.Decimal | null };
  },
  K extends keyof T,
>(rows: T[], key: K) {
  return new Map(rows.flatMap((row) => {
    const id = row[key];
    if (typeof id !== 'string') return [];
    return [[id, {
      count: row._count.id,
      amount: row._sum.amount ?? row._sum.totalAmount ?? new Prisma.Decimal(0),
    }] as const];
  }));
}

export async function GET(request: Request) {
  return hotelManagementApi(async () => {
    const params = new URL(request.url).searchParams;
    const parsed = querySchema.safeParse({
      from: params.get('from') ?? undefined,
      to: params.get('to') ?? undefined,
      receptionistId: params.get('receptionistId') ?? undefined,
      tab: params.get('tab') ?? undefined,
      page: params.get('page') ?? undefined,
    });
    if (!parsed.success) return NextResponse.json({ error: 'Filtres d’historique invalides.' }, { status: 400 });

    const configuration = await hotelConfiguration();
    const today = hotelDateKey(new Date(), configuration.timezone);
    const defaultFrom = shiftDays(parseDateOnly(today), -29).toISOString().slice(0, 10);
    const fromText = parsed.data.from ?? defaultFrom;
    const toText = parsed.data.to ?? today;
    const fromDate = parseDateOnly(fromText);
    const toDate = parseDateOnly(toText);
    const oldestAllowed = shiftDays(toDate, -36525);
    if (fromDate > toDate || fromDate < oldestAllowed) {
      return NextResponse.json({ error: 'Choisissez une période valide, limitée à 99 ans.' }, { status: 400 });
    }

    const endDate = shiftDays(toDate, 1);
    const from = parseHotelDateTime(`${fromText}T00:00`, configuration.timezone);
    const until = parseHotelDateTime(`${endDate.toISOString().slice(0, 10)}T00:00`, configuration.timezone);
    const range = { gte: from, lt: until };
    const receptionistUsers = await db.user.findMany({
      where: { platformAdmin: false, role: { is: { code: 'RECEPTIONIST' } } },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, email: true, active: true },
    });
    const selectedReceptionist = parsed.data.receptionistId
      ? receptionistUsers.find((user) => user.id === parsed.data.receptionistId)
      : undefined;
    if (parsed.data.receptionistId && !selectedReceptionist) {
      return NextResponse.json({ error: 'Le réceptionniste sélectionné est introuvable.' }, { status: 404 });
    }
    const receptionists = selectedReceptionist ? [selectedReceptionist] : receptionistUsers;
    const receptionistIds = receptionists.map((user) => user.id);
    const staffFilter = { in: receptionistIds };
    const clientWhere: Prisma.ClientWhereInput = { createdBy: staffFilter, createdAt: range };
    const reservationWhere: Prisma.ReservationWhereInput = { createdBy: staffFilter, checkInDate: { gte: fromDate, lt: endDate } };
    const paymentWhere: Prisma.PaymentWhereInput = {
      receivedBy: staffFilter,
      createdAt: range,
      restaurantOrderId: null,
      amount: { gt: 0 },
    };
    const restaurantReceiptWhere: Prisma.RestaurantOrderWhereInput = {
      paidBy: staffFilter,
      paidAt: range,
    };
    const cashWhere: Prisma.CashSessionWhereInput = { userId: staffFilter, openedAt: range };
    const reportWhere: Prisma.ReceptionShiftReportWhereInput = { userId: staffFilter, shiftDate: { gte: fromDate, lt: endDate } };
    const actorFilter = receptionistIds.length
      ? Prisma.sql`actorId IN (${Prisma.join(receptionistIds)})`
      : Prisma.sql`1 = 0`;
    const eventWhere = Prisma.sql`
      ${actorFilter}
      AND createdAt >= ${from}
      AND createdAt < ${until}
      AND (
        LEFT(action, CHAR_LENGTH(${receptionActionPrefixes[0]})) COLLATE utf8mb4_unicode_ci = ${receptionActionPrefixes[0]} COLLATE utf8mb4_unicode_ci
        OR LEFT(action, CHAR_LENGTH(${receptionActionPrefixes[1]})) COLLATE utf8mb4_unicode_ci = ${receptionActionPrefixes[1]} COLLATE utf8mb4_unicode_ci
      )
    `;

    const [
      clientsByStaff,
      reservationsByStaff,
      paymentsByStaff,
      restaurantReceiptsByStaff,
      cashSessionsByStaff,
      closedCashSessionsByStaff,
      reportsByStaff,
      eventsByStaff,
    ] = await Promise.all([
      db.client.groupBy({ by: ['createdBy'], where: clientWhere, _count: { id: true } }),
      db.reservation.groupBy({ by: ['createdBy'], where: reservationWhere, _count: { id: true } }),
      db.payment.groupBy({ by: ['receivedBy'], where: paymentWhere, _count: { id: true }, _sum: { amount: true } }),
      db.restaurantOrder.groupBy({ by: ['paidBy'], where: restaurantReceiptWhere, _count: { id: true }, _sum: { totalAmount: true } }),
      db.cashSession.groupBy({ by: ['userId'], where: cashWhere, _count: { id: true } }),
      db.cashSession.groupBy({ by: ['userId'], where: { userId: staffFilter, status: 'CLOSED', closedAt: range }, _count: { id: true } }),
      db.receptionShiftReport.groupBy({ by: ['userId'], where: reportWhere, _count: { id: true } }),
      db.$queryRaw<Array<{ actorId: string | null; count: bigint | number }>>`
        SELECT actorId, COUNT(*) AS count
        FROM AuditLog
        WHERE ${eventWhere}
        GROUP BY actorId
      `,
    ]);

    const clientCounts = groupedCounts(clientsByStaff, 'createdBy');
    const reservationCounts = groupedCounts(reservationsByStaff, 'createdBy');
    const paymentTotals = groupedAmounts(paymentsByStaff, 'receivedBy');
    const restaurantReceiptTotals = groupedAmounts(restaurantReceiptsByStaff, 'paidBy');
    const cashSessionCounts = groupedCounts(cashSessionsByStaff, 'userId');
    const closedCashSessionCounts = groupedCounts(closedCashSessionsByStaff, 'userId');
    const reportCounts = groupedCounts(reportsByStaff, 'userId');
    const eventCounts = new Map(eventsByStaff.flatMap((row) => (
      typeof row.actorId === 'string' ? [[row.actorId, Number(row.count)] as const] : []
    )));
    const staff = receptionists.map((user) => {
      const payments = paymentTotals.get(user.id);
      const restaurant = restaurantReceiptTotals.get(user.id);
      const revenue = (payments?.amount ?? new Prisma.Decimal(0)).add(restaurant?.amount ?? 0);
      return {
        ...user,
        clientsCreated: clientCounts.get(user.id) ?? 0,
        reservationsCreated: reservationCounts.get(user.id) ?? 0,
        receiptsCount: (payments?.count ?? 0) + (restaurant?.count ?? 0),
        revenue: revenue.toFixed(2),
        cashSessions: cashSessionCounts.get(user.id) ?? 0,
        closedCashSessions: closedCashSessionCounts.get(user.id) ?? 0,
        shiftReports: reportCounts.get(user.id) ?? 0,
        operations: eventCounts.get(user.id) ?? 0,
      };
    });

    let records: unknown[] = [];
    let total = 0;
    let totalPages = 1;
    const skip = (parsed.data.page - 1) * pageSize;

    if (parsed.data.tab === 'clients') {
      total = await db.client.count({ where: clientWhere });
      const rows = await db.client.findMany({
        where: clientWhere,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        select: {
          id: true, name: true, phone: true, email: true, nationality: true, address: true,
          idType: true, idNumber: true, idDocumentName: true, notes: true, createdAt: true,
          createdByName: true, creator: { select: { name: true } },
          _count: { select: { reservations: true } },
        },
      });
      records = rows.map((client) => ({
        ...client,
        createdAt: client.createdAt.toISOString(),
        registeredBy: client.createdByName ?? client.creator?.name ?? 'Réceptionniste inconnu',
        reservationCount: client._count.reservations,
      }));
      totalPages = Math.max(1, Math.ceil(total / pageSize));
    }

    if (parsed.data.tab === 'reservations') {
      total = await db.reservation.count({ where: reservationWhere });
      const rows = await db.reservation.findMany({
        where: reservationWhere,
        orderBy: [{ checkInDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: pageSize,
        include: {
          client: { select: { name: true, phone: true } },
          room: { select: { number: true } },
          creator: { select: { name: true } },
        },
      });
      records = rows.map((reservation) => ({
        id: reservation.id,
        reference: reservation.reference,
        status: reservation.status,
        checkInDate: reservation.checkInDate.toISOString().slice(0, 10),
        checkOutDate: reservation.checkOutDate.toISOString().slice(0, 10),
        clientName: reservation.client.name,
        clientPhone: reservation.client.phone,
        roomNumber: reservation.room?.number ?? null,
        adults: reservation.adults,
        children: reservation.children,
        nightlyRate: reservation.nightlyRate.toFixed(2),
        totalAmount: reservation.totalAmount.toFixed(2),
        createdAt: reservation.createdAt.toISOString(),
        receptionist: reservation.createdByName ?? reservation.creator.name,
      }));
      totalPages = Math.max(1, Math.ceil(total / pageSize));
    }

    if (parsed.data.tab === 'receipts') {
      const [paymentCount, restaurantCount] = await Promise.all([
        db.payment.count({ where: paymentWhere }),
        db.restaurantOrder.count({ where: restaurantReceiptWhere }),
      ]);
      total = paymentCount + restaurantCount;
      const [payments, restaurantOrders] = await Promise.all([
        db.payment.findMany({
          where: paymentWhere,
          orderBy: { createdAt: 'desc' },
          skip: (parsed.data.page - 1) * (pageSize / 2),
          take: pageSize / 2,
          include: {
            paymentMethod: { select: { name: true } },
            client: { select: { name: true } },
            folio: { include: { reservation: { select: { reference: true, client: { select: { name: true } }, room: { select: { number: true } } } } } },
          },
        }),
        db.restaurantOrder.findMany({
          where: restaurantReceiptWhere,
          orderBy: { paidAt: 'desc' },
          skip: (parsed.data.page - 1) * (pageSize / 2),
          take: pageSize / 2,
          select: {
            id: true, number: true, guestName: true, totalAmount: true, paidAt: true, paidByName: true,
            paymentMethod: { select: { name: true } }, room: { select: { number: true } },
          },
        }),
      ]);
      records = [
        ...payments.map((payment) => ({
          id: payment.id,
          type: 'Réception',
          createdAt: payment.createdAt.toISOString(),
          receptionist: staff.find((user) => user.id === payment.receivedBy)?.name ?? 'Réceptionniste inconnu',
          amount: payment.amount.toFixed(2),
          method: payment.paymentMethod.name,
          reference: payment.folio?.reservation.reference ?? payment.reference ?? 'Paiement direct',
          clientName: payment.folio?.reservation.client.name ?? payment.client?.name ?? '—',
          roomNumber: payment.folio?.reservation.room?.number ?? null,
          description: payment.description,
        })),
        ...restaurantOrders.map((order) => ({
          id: order.id,
          type: 'Restaurant',
          createdAt: order.paidAt!.toISOString(),
          receptionist: order.paidByName ?? 'Réceptionniste inconnu',
          amount: order.totalAmount.toFixed(2),
          method: order.paymentMethod?.name ?? 'Moyen désactivé',
          reference: order.number,
          clientName: order.guestName,
          roomNumber: order.room?.number ?? null,
          description: 'Encaissement direct restaurant',
        })),
      ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      totalPages = Math.max(
        1,
        Math.ceil(paymentCount / (pageSize / 2)),
        Math.ceil(restaurantCount / (pageSize / 2)),
      );
    }

    if (parsed.data.tab === 'cash') {
      total = await db.cashSession.count({ where: cashWhere });
      const rows = await db.cashSession.findMany({
        where: cashWhere,
        orderBy: { openedAt: 'desc' },
        skip,
        take: pageSize,
        include: { user: { select: { name: true } }, shiftReport: { select: { shiftType: true } } },
      });
      records = rows.map((session) => ({
        id: session.id,
        receptionist: session.user.name,
        status: session.status,
        shiftType: session.shiftReport?.shiftType ?? null,
        openedAt: session.openedAt.toISOString(),
        closedAt: session.closedAt?.toISOString() ?? null,
        openingAmount: session.openingAmount.toFixed(2),
        expectedCash: session.expectedCash?.toFixed(2) ?? null,
        countedAmount: session.countedAmount?.toFixed(2) ?? null,
        variance: session.variance?.toFixed(2) ?? null,
      }));
      totalPages = Math.max(1, Math.ceil(total / pageSize));
    }

    if (parsed.data.tab === 'reports') {
      total = await db.receptionShiftReport.count({ where: reportWhere });
      const rows = await db.receptionShiftReport.findMany({
        where: reportWhere,
        orderBy: [{ shiftDate: 'desc' }, { endedAt: 'desc' }],
        skip,
        take: pageSize,
        include: { user: { select: { name: true } }, expenses: { select: { amount: true } } },
      });
      records = rows.map((report) => ({
        id: report.id,
        receptionist: report.user.name,
        shiftDate: report.shiftDate.toISOString().slice(0, 10),
        shiftType: report.shiftType,
        startedAt: report.startedAt.toISOString(),
        endedAt: report.endedAt.toISOString(),
        summary: report.summary,
        incidentNotes: report.incidentNotes,
        handoverNotes: report.handoverNotes,
        expenseCount: report.expenses.length,
        expenseTotal: report.expenses.reduce((sum, expense) => sum.add(expense.amount), new Prisma.Decimal(0)).toFixed(2),
      }));
      totalPages = Math.max(1, Math.ceil(total / pageSize));
    }

    if (parsed.data.tab === 'activity') {
      const countRows = await db.$queryRaw<Array<{ count: bigint | number }>>`
        SELECT COUNT(*) AS count
        FROM AuditLog
        WHERE ${eventWhere}
      `;
      total = Number(countRows[0]?.count ?? 0);
      const rows = await db.$queryRaw<Array<{
        id: string;
        actorId: string | null;
        action: string;
        result: string;
        targetId: string | null;
        details: unknown;
        createdAt: Date;
      }>>`
        SELECT id, actorId, action, result, targetId, details, createdAt
        FROM AuditLog
        WHERE ${eventWhere}
        ORDER BY createdAt DESC
        LIMIT ${pageSize} OFFSET ${skip}
      `;
      const actorNames = new Map(receptionists.map((user) => [user.id, user.name]));
      records = rows.map((event) => ({
        ...event,
        actor: event.actorId ? actorNames.get(event.actorId) ?? 'Réceptionniste inconnu' : 'Système',
        details: typeof event.details === 'string' ? JSON.parse(event.details) : event.details,
        createdAt: event.createdAt.toISOString(),
      }));
      totalPages = Math.max(1, Math.ceil(total / pageSize));
    }

    return NextResponse.json({
      hotel: { currency: configuration.currency, timezone: configuration.timezone },
      period: { from: fromText, to: toText },
      receptionists: receptionistUsers,
      staff,
      tab: parsed.data.tab,
      records,
      pagination: { page: parsed.data.page, pageSize, total, totalPages },
    });
  });
}
