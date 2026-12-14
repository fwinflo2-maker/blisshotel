import { NextResponse } from 'next/server';
import { authorizedScope, roomAssignmentWhere } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { hotelDateKey, parseDateOnly } from '@/server/reception';
import { hotelConfiguration } from '@/server/hotel';
import { DEFAULT_BREAKFAST_PRICE_XAF, nightlyRatePolicy } from '@/features/reception/domain';
import { convertFromXaf } from '@/server/currency';
import { closeOverdueSiestas } from '@/server/stay-checkout';

export const instant = false;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = await authorizedScope('rooms.view');
    await closeOverdueSiestas();
    const configuration = await hotelConfiguration();
    const startText = url.searchParams.get('from') ?? hotelDateKey(new Date(), configuration.timezone);
    const start = parseDateOnly(startText);
    const endText = url.searchParams.get('to') ?? new Date(start.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
    const end = parseDateOnly(endText);
    if (end <= start || end.getTime() - start.getTime() > 62 * 86_400_000) {
      return NextResponse.json({ error: 'La période doit être comprise entre 1 et 62 jours.' }, { status: 400 });
    }

    const breakfast = await db.restaurantMenuItem.findUnique({
      where: { code: 'BREAKFAST_ROOM_NIGHT' },
      select: { active: true, price: true },
    });
    const rooms = await db.room.findMany({
      where: { active: true, ...roomAssignmentWhere(scope) },
      orderBy: [{ floor: 'asc' }, { number: 'asc' }],
      include: {
        category: { select: { name: true, capacity: true, nightlyRate: true, siestaRate: true } },
        reservations: {
          where: {
            status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] },
            OR: [
              { checkInDate: { lt: end }, checkOutDate: { gt: start } },
              { status: 'CHECKED_IN', stay: { is: { checkedOutAt: null } } },
            ],
          },
          orderBy: { checkInDate: 'asc' },
          select: {
            id: true,
            reference: true,
            status: true,
            stayType: true,
            checkInDate: true,
            checkOutDate: true,
            plannedCheckInAt: true,
            plannedCheckOutAt: true,
            stay: { select: { checkedInAt: true, expectedCheckOutAt: true, checkedOutAt: true } },
            client: { select: { name: true } },
          },
        },
      },
    });
    const activeStays = rooms.length ? await db.reservation.findMany({
      where: { roomId: { in: rooms.map((room) => room.id) }, stay: { is: { checkedOutAt: null } } },
      include: { client: { select: { name: true } }, folio: { include: { lines: { select: { amount: true, restaurantOrderId: true } }, payments: { select: { amount: true } } } } },
    }) : [];
    const guestByRoom = new Map(activeStays.flatMap((stay) => stay.roomId ? [[stay.roomId, {
      name: stay.client.name,
      restaurantBilled: stay.folio?.lines.filter((line) => line.restaurantOrderId !== null).reduce((sum, line) => sum + Number(line.amount), 0) ?? 0,
      folioBalance: stay.folio ? Math.max(0, stay.folio.lines.reduce((sum, line) => sum + Number(line.amount), 0) - stay.folio.payments.reduce((sum, payment) => sum + Number(payment.amount), 0)) : 0,
    }] as const] : []));
    const presentedRooms = await Promise.all(rooms.map(async (room) => {
      const isHotelAdmin = scope.roleCode === 'HOTEL_ADMIN';
      const canSeeRates = !isHotelAdmin || scope.permissions.includes('rooms.rates.view');
      const currentStay = guestByRoom.get(room.id);
      const currentGuest = currentStay?.name ?? null;
      const nightlyMinimum = (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2);
      const nightlyMaximum = (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2);
      const policyInXaf = nightlyRatePolicy(nightlyMinimum, nightlyMaximum);
      const [minimum, maximum, categoryRate, breakfastPrice] = canSeeRates
        ? await Promise.all([
          convertFromXaf(policyInXaf.minimum, configuration.currency),
          convertFromXaf(policyInXaf.maximum, configuration.currency),
          convertFromXaf(room.category.nightlyRate, configuration.currency),
          convertFromXaf(breakfast?.active ? breakfast.price : DEFAULT_BREAKFAST_PRICE_XAF, configuration.currency),
        ])
        : [null, null, null, null];
      const siestaMinimum = room.siestaRateMin ?? room.category.siestaRate;
      const siestaMaximum = room.siestaRateMax ?? siestaMinimum;
      const [siestaMin, siestaMax] = canSeeRates && siestaMinimum
        ? await Promise.all([
          convertFromXaf(siestaMinimum, configuration.currency),
          siestaMaximum ? convertFromXaf(siestaMaximum, configuration.currency) : convertFromXaf(siestaMinimum, configuration.currency),
        ])
        : [null, null];
      const reason = room.status === 'OUT_OF_SERVICE' ? 'Indisponible' : null;
      return {
        id: room.id,
        number: room.number,
        floor: room.floor,
        status: currentGuest ? 'OCCUPIED' : room.status === 'OCCUPIED'
          ? room.housekeepingStatus === 'CLEAN' && room.technicalStatus === 'OPERATIONAL' ? 'AVAILABLE' : 'DIRTY'
          : room.status,
        housekeepingStatus: room.housekeepingStatus,
        technicalStatus: room.technicalStatus,
        active: room.active,
        hasOpenHousekeepingTask: false,
        receptionistBlocked: false,
        unavailableReason: reason,
        currentGuest,
        restaurantBilled: currentStay?.restaurantBilled ?? 0,
        folioBalance: currentStay?.folioBalance ?? 0,
        category: room.category.name,
        capacity: room.category.capacity,
        ...(!canSeeRates ? {} : {
          nightlyRateMin: minimum!.toFixed(2),
          nightlyRateMax: maximum!.toFixed(2),
          nightlyRate: categoryRate!.toFixed(2),
          siestaRateMin: siestaMin?.toFixed(2) ?? null,
          siestaRateMax: siestaMax?.toFixed(2) ?? null,
          breakfastPriceInput: breakfastPrice?.toFixed(2) ?? null,
        }),
        reservations: room.reservations.filter((reservation) => !isHotelAdmin
          || scope.permissions.includes('reservations.view')
          || (scope.permissions.includes('stays.view') && reservation.status === 'CHECKED_IN')).map((reservation) => ({
          ...reservation,
          checkInDate: reservation.checkInDate.toISOString().slice(0, 10),
          checkOutDate: reservation.checkOutDate.toISOString().slice(0, 10),
          plannedCheckInAt: reservation.plannedCheckInAt?.toISOString() ?? null,
          plannedCheckOutAt: reservation.plannedCheckOutAt?.toISOString() ?? null,
          stay: reservation.stay ? {
            checkedInAt: reservation.stay.checkedInAt.toISOString(),
            expectedCheckOutAt: reservation.stay.expectedCheckOutAt?.toISOString() ?? null,
            checkedOutAt: reservation.stay.checkedOutAt?.toISOString() ?? null,
          } : null,
          ...(reservation.status === 'CHECKED_IN' ? { client: { name: reservation.client.name } } : {}),
        })),
      };
    }));
    return NextResponse.json({
      from: startText,
      to: endText,
      rooms: presentedRooms,
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
