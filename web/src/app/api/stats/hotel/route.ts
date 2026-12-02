import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { requireSession } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { hotelDateKey, parseDateOnly } from '@/server/reception';
import { folioTotals } from '@/server/reception';

export const instant = false;

const DAY_MS = 86_400_000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS);

/**
 * Indicateurs hôteliers de la période : occupation, ADR, RevPAR, ALOS, taux
 * d'annulation, fenêtre de réservation, encaissements, mix des moyens de
 * paiement, revenus restaurant et série quotidienne facturé/encaissé.
 */
export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const roleCode = session.user.role?.code ?? '';
    if (!session.user.platformAdmin && !['OWNER', 'ACCOUNTANT', 'GENERAL_MANAGER'].includes(roleCode)) {
      throw new AppError(403, 'Les statistiques hôtelières sont réservées à la direction et à la comptabilité.');
    }
    const configuration = await hotelConfiguration();
    const url = new URL(request.url);
    const todayKey = hotelDateKey(new Date(), configuration.timezone);
    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const fromKey = /^\d{4}-\d{2}-\d{2}$/.test(fromParam ?? '') ? fromParam! : `${todayKey.slice(0, 8)}01`;
    const toKey = /^\d{4}-\d{2}-\d{2}$/.test(toParam ?? '') ? toParam! : todayKey;
    if (fromKey > toKey) throw new AppError(400, 'La date de début doit précéder la date de fin.');
    const periodDays = Math.min(daysBetween(parseDateOnly(fromKey), parseDateOnly(toKey)) + 1, 370);
    const from = parseDateOnly(fromKey);
    const toExclusive = new Date(parseDateOnly(toKey).getTime() + DAY_MS);

    const [rooms, stayedReservations, createdReservations, payments, invoices, restaurantOrders, openFolios, activeStays] = await Promise.all([
      db.room.findMany({
        where: { active: true },
        select: { id: true, status: true, technicalStatus: true },
      }),
      db.reservation.findMany({
        where: {
          roomId: { not: null },
          status: { in: ['CHECKED_IN', 'CHECKED_OUT'] },
          checkOutDate: { gt: from },
          checkInDate: { lt: toExclusive },
        },
        select: { checkInDate: true, checkOutDate: true, nightlyRate: true, totalAmount: true, checkedOutAt: true },
      }),
      db.reservation.findMany({
        where: { createdAt: { gte: from, lt: toExclusive } },
        select: { status: true, createdAt: true, checkInDate: true },
      }),
      db.payment.findMany({
        where: { createdAt: { gte: from, lt: toExclusive }, amount: { gt: 0 } },
        select: { amount: true, createdAt: true, paymentMethod: { select: { code: true, name: true } } },
      }),
      db.invoice.findMany({
        where: { issuedAt: { gte: from, lt: toExclusive } },
        select: { totalAmount: true, issuedAt: true },
      }),
      db.restaurantOrder.findMany({
        where: { status: { not: 'REJECTED' }, OR: [{ confirmedAt: { gte: from, lt: toExclusive } }, { paidAt: { gte: from, lt: toExclusive } }] },
        select: { totalAmount: true },
      }),
      db.folio.findMany({
        where: { status: 'OPEN' },
        include: { lines: { select: { amount: true } }, payments: { select: { amount: true } } },
      }),
      db.stay.count({ where: { checkedOutAt: null } }),
    ]);

    const toKeyDate = parseDateOnly(toKey);
    let soldNights = 0;
    let roomRevenue = new Prisma.Decimal(0);
    let actualNightsTotal = 0;
    let completedStays = 0;
    for (const reservation of stayedReservations) {
      const stayFrom = reservation.checkInDate > from ? reservation.checkInDate : from;
      const stayTo = reservation.checkOutDate < toExclusive ? reservation.checkOutDate : toExclusive;
      const nights = Math.max(0, daysBetween(stayFrom, stayTo));
      soldNights += nights;
      roomRevenue = roomRevenue.add(reservation.nightlyRate.mul(nights));
      if (reservation.checkedOutAt) {
        completedStays++;
        actualNightsTotal += Math.max(1, daysBetween(reservation.checkInDate, reservation.checkOutDate));
      }
    }

    const sellableRooms = rooms.filter((room) => room.status !== 'OUT_OF_SERVICE' && room.technicalStatus === 'OPERATIONAL').length;
    const availableRoomNights = Math.max(sellableRooms, 0) * periodDays;
    const occupancyRate = availableRoomNights > 0 ? (soldNights / availableRoomNights) * 100 : 0;
    const adr = soldNights > 0 ? roomRevenue.div(soldNights) : new Prisma.Decimal(0);
    const revpar = availableRoomNights > 0 ? roomRevenue.div(availableRoomNights) : new Prisma.Decimal(0);
    const alos = completedStays > 0 ? actualNightsTotal / completedStays : 0;

    const totalCreated = createdReservations.length;
    const cancelledCreated = createdReservations.filter((reservation) => reservation.status === 'CANCELLED').length;
    const cancellationRate = totalCreated > 0 ? (cancelledCreated / totalCreated) * 100 : 0;
    const leadTimes = createdReservations
      .filter((reservation) => reservation.checkInDate > reservation.createdAt)
      .map((reservation) => daysBetween(reservation.createdAt, reservation.checkInDate));
    const avgLeadTime = leadTimes.length ? leadTimes.reduce((sum, value) => sum + value, 0) / leadTimes.length : 0;

    const collected = payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
    const byMethod = new Map<string, { code: string; name: string; amount: Prisma.Decimal; count: number }>();
    for (const payment of payments) {
      const key = payment.paymentMethod.code;
      const row = byMethod.get(key) ?? { code: key, name: payment.paymentMethod.name, amount: new Prisma.Decimal(0), count: 0 };
      row.amount = row.amount.add(payment.amount);
      row.count++;
      byMethod.set(key, row);
    }
    const invoiced = invoices.reduce((sum, invoice) => sum.add(invoice.totalAmount), new Prisma.Decimal(0));
    const restaurantRevenue = restaurantOrders.reduce((sum, order) => sum.add(order.totalAmount), new Prisma.Decimal(0));
    const outstanding = openFolios.reduce((sum, folio) => sum.add(folioTotals(folio).balance), new Prisma.Decimal(0));

    const series = new Map<string, { date: string; collected: number; invoiced: number }>();
    for (let offset = 0; offset < periodDays; offset++) {
      const key = dateKey(new Date(from.getTime() + offset * DAY_MS));
      series.set(key, { date: key, collected: 0, invoiced: 0 });
    }
    for (const payment of payments) {
      const key = dateKey(payment.createdAt);
      const row = series.get(key);
      if (row) row.collected += Number(payment.amount);
    }
    for (const invoice of invoices) {
      const key = dateKey(invoice.issuedAt);
      const row = series.get(key);
      if (row) row.invoiced += Number(invoice.totalAmount);
    }

    return NextResponse.json({
      period: { from: fromKey, to: toKey, days: periodDays },
      occupancy: {
        rate: Number(occupancyRate.toFixed(1)),
        soldNights,
        availableRoomNights,
        roomsSellable: sellableRooms,
        roomsTotal: rooms.length,
      },
      rates: {
        adr: adr.toFixed(2),
        revpar: revpar.toFixed(2),
        roomRevenue: roomRevenue.toFixed(2),
      },
      stays: { alos: Number(alos.toFixed(1)), completedStays, activeStays, cancellationRate: Number(cancellationRate.toFixed(1)), avgLeadTimeDays: Number(avgLeadTime.toFixed(0)) },
      revenue: {
        invoiced: invoiced.toFixed(2),
        invoiceCount: invoices.length,
        collected: collected.toFixed(2),
        paymentCount: payments.length,
        restaurant: restaurantRevenue.toFixed(2),
        restaurantOrders: restaurantOrders.length,
        outstanding: outstanding.toFixed(2),
        totalRevenue: roomRevenue.add(restaurantRevenue).toFixed(2),
      },
      paymentsByMethod: [...byMethod.values()].map((row) => ({ code: row.code, name: row.name, amount: row.amount.toFixed(2), count: row.count })),
      series: [...series.values()],
      currency: configuration.currency,
      timezone: configuration.timezone,
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
