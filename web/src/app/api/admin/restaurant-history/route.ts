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
  staffId: z.string().optional(),
  tab: z.enum(['summary', 'orders', 'collections', 'cash', 'stock', 'activity']).default('summary'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

const pageSize = 100;
const restaurantActionPrefix = 'RESTAURANT_';
const shiftDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
};

export async function GET(request: Request) {
  return hotelManagementApi(async () => {
    const params = new URL(request.url).searchParams;
    const parsed = querySchema.safeParse({
      from: params.get('from') ?? undefined,
      to: params.get('to') ?? undefined,
      staffId: params.get('staffId') ?? undefined,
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
    if (fromDate > toDate || fromDate < shiftDays(toDate, -36525)) {
      return NextResponse.json({ error: 'Choisissez une période valide, limitée à 99 ans.' }, { status: 400 });
    }
    const endDate = shiftDays(toDate, 1);
    const from = parseHotelDateTime(`${fromText}T00:00`, configuration.timezone);
    const until = parseHotelDateTime(`${endDate.toISOString().slice(0, 10)}T00:00`, configuration.timezone);
    const range = { gte: from, lt: until };

    const staffUsers = await db.user.findMany({
      where: { platformAdmin: false, role: { is: { code: { in: ['BAR_SERVER', 'RESTAURANT_MANAGER'] } } } },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, email: true, active: true, role: { select: { code: true, name: true } } },
    });
    const selectedStaff = parsed.data.staffId
      ? staffUsers.find((staff) => staff.id === parsed.data.staffId)
      : undefined;
    if (parsed.data.staffId && !selectedStaff) {
      return NextResponse.json({ error: 'Le membre du personnel sélectionné est introuvable.' }, { status: 404 });
    }
    const staff = selectedStaff ? [selectedStaff] : staffUsers;
    const staffIds = staff.map((person) => person.id);
    const staffFilter = { in: staffIds };
    const orderWhere: Prisma.RestaurantOrderWhereInput = { createdBy: staffFilter, createdAt: range };
    const collectionWhere: Prisma.RestaurantOrderWhereInput = { paidBy: staffFilter, paidAt: range };
    const cashWhere: Prisma.CashSessionWhereInput = { userId: staffFilter, openedAt: range };
    const stockWhere: Prisma.RestaurantStockMovementWhereInput = { createdBy: staffFilter, createdAt: range };
    const actorFilter = staffIds.length
      ? Prisma.sql`actorId IN (${Prisma.join(staffIds)})`
      : Prisma.sql`1 = 0`;
    const eventWhere = Prisma.sql`
      ${actorFilter}
      AND createdAt >= ${from}
      AND createdAt < ${until}
      AND LEFT(action, CHAR_LENGTH(${restaurantActionPrefix})) COLLATE utf8mb4_unicode_ci = ${restaurantActionPrefix} COLLATE utf8mb4_unicode_ci
    `;

    const [
      orderRows,
      collectedRows,
      cashRows,
      closedCashRows,
      stockRows,
      eventRows,
    ] = await Promise.all([
      db.restaurantOrder.findMany({ where: orderWhere, select: { createdBy: true, status: true, totalAmount: true } }),
      db.restaurantOrder.findMany({ where: collectionWhere, select: { paidBy: true, totalAmount: true } }),
      db.cashSession.findMany({ where: cashWhere, select: { userId: true } }),
      db.cashSession.findMany({ where: { userId: staffFilter, status: 'CLOSED', closedAt: range }, select: { userId: true } }),
      db.restaurantStockMovement.findMany({ where: stockWhere, select: { createdBy: true } }),
      db.$queryRaw<Array<{ actorId: string | null }>>`
        SELECT actorId
        FROM AuditLog
        WHERE ${eventWhere}
      `,
    ]);

    const countBy = <T,>(rows: T[], key: (row: T) => string | null) => {
      const counts = new Map<string, number>();
      for (const row of rows) {
        const id = key(row);
        if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return counts;
    };
    const orderCounts = new Map<string, number>();
    const salesByStaff = new Map<string, Prisma.Decimal>();
    for (const order of orderRows) {
      orderCounts.set(order.createdBy, (orderCounts.get(order.createdBy) ?? 0) + 1);
      if (order.status === 'SERVED') salesByStaff.set(order.createdBy, (salesByStaff.get(order.createdBy) ?? new Prisma.Decimal(0)).add(order.totalAmount));
    }
    const collectionCounts = new Map<string, number>();
    const collectionAmounts = new Map<string, Prisma.Decimal>();
    for (const order of collectedRows) {
      if (!order.paidBy) continue;
      collectionCounts.set(order.paidBy, (collectionCounts.get(order.paidBy) ?? 0) + 1);
      collectionAmounts.set(order.paidBy, (collectionAmounts.get(order.paidBy) ?? new Prisma.Decimal(0)).add(order.totalAmount));
    }
    const cashCounts = countBy(cashRows, (row) => row.userId);
    const closedCashCounts = countBy(closedCashRows, (row) => row.userId);
    const stockCounts = countBy(stockRows, (row) => row.createdBy);
    const operationCounts = countBy(eventRows, (row) => row.actorId);

    const staffSummary = staff.map((person) => ({
      id: person.id,
      name: person.name,
      email: person.email,
      active: person.active,
      role: person.role?.code === 'RESTAURANT_MANAGER' ? 'Responsable Restaurant & Bar' : 'Serveur(e) Bar-Restaurant',
      orders: orderCounts.get(person.id) ?? 0,
      sales: (salesByStaff.get(person.id) ?? new Prisma.Decimal(0)).toFixed(2),
      collections: collectionCounts.get(person.id) ?? 0,
      collected: (collectionAmounts.get(person.id) ?? new Prisma.Decimal(0)).toFixed(2),
      cashSessions: cashCounts.get(person.id) ?? 0,
      closedCashSessions: closedCashCounts.get(person.id) ?? 0,
      stockMovements: stockCounts.get(person.id) ?? 0,
      operations: operationCounts.get(person.id) ?? 0,
    }));

    let records: unknown[] = [];
    let total = 0;
    const skip = (parsed.data.page - 1) * pageSize;

    if (parsed.data.tab === 'orders') {
      total = await db.restaurantOrder.count({ where: orderWhere });
      const rows = await db.restaurantOrder.findMany({
        where: orderWhere,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: pageSize,
        include: {
          paymentMethod: { select: { name: true } },
          room: { select: { number: true } },
        },
      });
      records = rows.map((order) => ({
        id: order.id,
        number: order.number,
        source: order.source,
        status: order.status,
        guestName: order.guestName,
        roomNumber: order.room?.number ?? null,
        totalAmount: order.totalAmount.toFixed(2),
        createdByName: order.createdByName,
        paidByName: order.paidByName,
        paymentMethod: order.paymentMethod?.name ?? null,
        createdAt: order.createdAt.toISOString(),
        paidAt: order.paidAt?.toISOString() ?? null,
      }));
    } else if (parsed.data.tab === 'collections') {
      total = await db.restaurantOrder.count({ where: collectionWhere });
      const rows = await db.restaurantOrder.findMany({
        where: collectionWhere,
        orderBy: [{ paidAt: 'desc' }],
        skip,
        take: pageSize,
        include: { paymentMethod: { select: { name: true } }, room: { select: { number: true } } },
      });
      records = rows.map((order) => ({
        id: order.id,
        number: order.number,
        guestName: order.guestName,
        roomNumber: order.room?.number ?? null,
        amount: order.totalAmount.toFixed(2),
        method: order.paymentMethod?.name ?? 'Moyen désactivé',
        collectedBy: order.paidByName ?? 'Personnel inconnu',
        collectedAt: order.paidAt?.toISOString() ?? null,
      }));
    } else if (parsed.data.tab === 'cash') {
      total = await db.cashSession.count({ where: cashWhere });
      const rows = await db.cashSession.findMany({
        where: cashWhere,
        orderBy: [{ openedAt: 'desc' }],
        skip,
        take: pageSize,
        include: { user: { select: { name: true } } },
      });
      records = rows.map((session) => ({
        id: session.id,
        staffName: session.user.name,
        status: session.status,
        openedAt: session.openedAt.toISOString(),
        closedAt: session.closedAt?.toISOString() ?? null,
        openingAmount: session.openingAmount.toFixed(2),
        expectedCash: session.expectedCash?.toFixed(2) ?? null,
        countedAmount: session.countedAmount?.toFixed(2) ?? null,
        variance: session.variance?.toFixed(2) ?? null,
      }));
    } else if (parsed.data.tab === 'stock') {
      total = await db.restaurantStockMovement.count({ where: stockWhere });
      const rows = await db.restaurantStockMovement.findMany({
        where: stockWhere,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: pageSize,
        include: { menuItem: { select: { name: true, stockUnit: true } } },
      });
      records = rows.map((movement) => ({
        id: movement.id,
        itemName: movement.menuItem.name,
        type: movement.type,
        quantity: movement.quantity.toFixed(2),
        stockUnit: movement.menuItem.stockUnit,
        previousQuantity: movement.previousQuantity?.toFixed(2) ?? null,
        resultingQuantity: movement.resultingQuantity?.toFixed(2) ?? null,
        note: movement.note,
        createdByName: movement.createdByName,
        createdAt: movement.createdAt.toISOString(),
      }));
    } else if (parsed.data.tab === 'activity') {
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
      const actorNames = new Map(staffUsers.map((person) => [person.id, person.name]));
      records = rows.map((event) => ({
        ...event,
        actor: event.actorId ? actorNames.get(event.actorId) ?? 'Personnel inconnu' : 'Système',
        details: typeof event.details === 'string' ? JSON.parse(event.details) : event.details,
        createdAt: event.createdAt.toISOString(),
      }));
    }

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return NextResponse.json({
      hotel: { currency: configuration.currency, timezone: configuration.timezone },
      period: { from: fromText, to: toText },
      staff: staffUsers,
      summary: staffSummary,
      tab: parsed.data.tab,
      records,
      pagination: { page: parsed.data.page, pageSize, total, totalPages },
    });
  });
}
