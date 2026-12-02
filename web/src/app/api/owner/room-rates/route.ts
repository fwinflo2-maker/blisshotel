import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/server/db';
import { AppError } from '@/server/policy';
import { hotelManagementApi } from '@/server/platform-admin';
import { hotelConfiguration } from '@/server/hotel';
import { convertFromXaf, convertToXaf } from '@/server/currency';
import { countNights } from '@/server/reception';
import { nightlyRatePolicy, receptionistBonusEntitlement } from '@/features/reception/domain';

export const instant = false;

const money = z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/);
const rateValue = z.union([money, z.literal(''), z.null()]);

const SCOPE_STATUSES = {
  past: ['CHECKED_OUT'],
  current: ['CHECKED_IN'],
  future: ['PENDING', 'CONFIRMED'],
} as const;

type Scope = keyof typeof SCOPE_STATUSES;

export async function GET() {
  return hotelManagementApi(async () => {
    const configuration = await hotelConfiguration();
    const [rooms, reservationRows] = await Promise.all([
      db.room.findMany({
        where: { active: true },
        orderBy: [{ floor: 'asc' }, { number: 'asc' }],
        include: { category: { select: { name: true } } },
      }),
      db.reservation.findMany({
        where: { roomId: { not: null }, stayType: 'OVERNIGHT', status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] } },
        select: { roomId: true, status: true },
      }),
    ]);
    const counts = new Map<string, { past: number; current: number; future: number }>();
    for (const row of reservationRows) {
      if (!row.roomId) continue;
      const entry = counts.get(row.roomId) ?? { past: 0, current: 0, future: 0 };
      if (row.status === 'CHECKED_OUT') entry.past += 1;
      else if (row.status === 'CHECKED_IN') entry.current += 1;
      else entry.future += 1;
      counts.set(row.roomId, entry);
    }
    const presented = await Promise.all(rooms.map(async (room) => ({
      id: room.id,
      number: room.number,
      floor: room.floor,
      category: room.category.name,
      status: room.status,
      nightlyRateMin: room.nightlyRateMin ? (await convertFromXaf(room.nightlyRateMin, configuration.currency)).toFixed(2) : null,
      nightlyRateMax: room.nightlyRateMax ? (await convertFromXaf(room.nightlyRateMax, configuration.currency)).toFixed(2) : null,
      siestaRateMin: room.siestaRateMin ? (await convertFromXaf(room.siestaRateMin, configuration.currency)).toFixed(2) : null,
      siestaRateMax: room.siestaRateMax ? (await convertFromXaf(room.siestaRateMax, configuration.currency)).toFixed(2) : null,
      reservations: counts.get(room.id) ?? { past: 0, current: 0, future: 0 },
    })));
    return NextResponse.json({ currency: configuration.currency, rooms: presented });
  });
}

const patchSchema = z.object({
  roomId: z.string().min(1),
  nightlyRateMin: rateValue.optional(),
  nightlyRateMax: rateValue.optional(),
  siestaRateMin: rateValue.optional(),
  siestaRateMax: rateValue.optional(),
  applyRate: money.optional(),
  scopes: z.array(z.enum(['past', 'current', 'future'])).min(1).max(3).optional(),
}).refine(
  (value) => value.nightlyRateMin !== undefined || value.nightlyRateMax !== undefined
    || value.siestaRateMin !== undefined || value.siestaRateMax !== undefined
    || value.applyRate !== undefined,
  'Aucune modification fournie.',
).refine(
  (value) => value.applyRate === undefined || (value.scopes?.length ?? 0) > 0,
  'Choisissez au moins une portée pour appliquer le nouveau tarif.',
);

export async function PATCH(request: Request) {
  return hotelManagementApi(async (actor) => {
    const parsed = patchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Modification tarifaire invalide.' }, { status: 400 });
    const input = parsed.data;
    const configuration = await hotelConfiguration();

    const converted = {
      nightlyRateMin: input.nightlyRateMin ? await convertToXaf(input.nightlyRateMin, configuration.currency) : undefined,
      nightlyRateMax: input.nightlyRateMax ? await convertToXaf(input.nightlyRateMax, configuration.currency) : undefined,
      siestaRateMin: input.siestaRateMin ? await convertToXaf(input.siestaRateMin, configuration.currency) : undefined,
      siestaRateMax: input.siestaRateMax ? await convertToXaf(input.siestaRateMax, configuration.currency) : undefined,
      applyRate: input.applyRate ? await convertToXaf(input.applyRate, configuration.currency) : undefined,
    };

    const result = await db.$transaction(async (tx) => {
      const before = await tx.room.findUnique({
        where: { id: input.roomId },
        include: { category: { select: { nightlyRate: true } } },
      });
      if (!before) throw new AppError(404, 'Chambre introuvable.');

      const nextNightlyMin = input.nightlyRateMin === undefined ? before.nightlyRateMin : input.nightlyRateMin ? converted.nightlyRateMin! : null;
      const nextNightlyMax = input.nightlyRateMax === undefined ? before.nightlyRateMax : input.nightlyRateMax ? converted.nightlyRateMax! : null;
      if ((nextNightlyMin && nextNightlyMax && nextNightlyMin.gt(nextNightlyMax)) || Boolean(nextNightlyMin) !== Boolean(nextNightlyMax)) {
        throw new AppError(400, 'Configurez les deux bornes tarifaires et vérifiez que le minimum ne dépasse pas le maximum.');
      }
      const nextSiestaMin = input.siestaRateMin === undefined ? before.siestaRateMin : input.siestaRateMin ? converted.siestaRateMin! : null;
      const nextSiestaMax = input.siestaRateMax === undefined ? before.siestaRateMax : input.siestaRateMax ? converted.siestaRateMax! : null;
      if ((nextSiestaMin && nextSiestaMax && nextSiestaMin.gt(nextSiestaMax)) || Boolean(nextSiestaMin) !== Boolean(nextSiestaMax)) {
        throw new AppError(400, 'Configurez les deux bornes de sieste et vérifiez que le minimum ne dépasse pas le maximum.');
      }

      const room = await tx.room.update({
        where: { id: before.id },
        data: {
          ...(input.nightlyRateMin !== undefined ? { nightlyRateMin: nextNightlyMin } : {}),
          ...(input.nightlyRateMax !== undefined ? { nightlyRateMax: nextNightlyMax } : {}),
          ...(input.siestaRateMin !== undefined ? { siestaRateMin: nextSiestaMin } : {}),
          ...(input.siestaRateMax !== undefined ? { siestaRateMax: nextSiestaMax } : {}),
        },
        include: { category: { select: { nightlyRate: true } } },
      });

      const summary = {
        repriced: 0,
        skippedSiesta: 0,
        accommodationLinesUpdated: 0,
        invoicesUpdated: 0,
        commissionsAdjusted: 0,
        bonusesAdjusted: 0,
      };

      if (converted.applyRate) {
        const newRate = converted.applyRate;
        const statuses = [...new Set((input.scopes ?? []).flatMap((scope: Scope) => [...SCOPE_STATUSES[scope]]))];
        const policyMaximum = nightlyRatePolicy(
          (nextNightlyMin ?? room.category.nightlyRate).toFixed(2),
          (nextNightlyMax ?? room.category.nightlyRate).toFixed(2),
        ).maximum;
        const bonusEntitlement = new Prisma.Decimal(receptionistBonusEntitlement(newRate.toFixed(2), policyMaximum));
        const reservations = await tx.reservation.findMany({
          where: { roomId: room.id, status: { in: statuses } },
          include: {
            folio: {
              include: {
                lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
                invoice: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        });

        for (const reservation of reservations) {
          if (reservation.stayType !== 'OVERNIGHT') {
            summary.skippedSiesta += 1;
            continue;
          }
          const nights = Math.max(countNights(reservation.checkInDate, reservation.checkOutDate), 1);
          const newTotal = newRate.mul(nights).toDecimalPlaces(2);
          if (newTotal.gt('99999999.99')) {
            throw new AppError(400, `Le nouveau tarif dépasse la limite comptable pour la réservation ${reservation.reference}.`);
          }
          const folio = reservation.folio;
          const accommodationLines = folio?.lines.filter((line) => line.type === 'ACCOMMODATION') ?? [];
          const previousAccommodation = accommodationLines.reduce((total, line) => total.add(line.amount), new Prisma.Decimal(0));
          const preservedExtras = folio ? Prisma.Decimal.max(reservation.totalAmount.sub(previousAccommodation), 0) : new Prisma.Decimal(0);
          const newReservationTotal = newTotal.add(preservedExtras).toDecimalPlaces(2);
          if (newReservationTotal.gt('99999999.99')) {
            throw new AppError(400, `Le nouveau total dépasse la limite comptable pour la réservation ${reservation.reference}.`);
          }
          await tx.reservation.update({
            where: { id: reservation.id },
            data: {
              nightlyRate: newRate,
              totalAmount: newReservationTotal,
              inputNightlyRate: new Prisma.Decimal(input.applyRate!),
              inputCurrency: configuration.currency,
              rateReason: reservation.rateReason ?? 'Ajustement tarifaire décidé par la direction',
            },
          });
          summary.repriced += 1;

          if (folio) {
            const otherLines = folio.lines.filter((line) => line.type !== 'ACCOMMODATION');
            const accommodation = accommodationLines;
            const nextAmounts = new Map<string, Prisma.Decimal>();
            if (accommodation.length) {
              if (previousAccommodation.gt(0)) {
                let allocated = new Prisma.Decimal(0);
                accommodation.forEach((line, index) => {
                  const amount = index === accommodation.length - 1
                    ? newTotal.sub(allocated)
                    : line.amount.mul(newTotal).div(previousAccommodation).toDecimalPlaces(2);
                  allocated = allocated.add(amount);
                  nextAmounts.set(line.id, amount);
                });
              } else {
                accommodation.forEach((line, index) => nextAmounts.set(line.id, index === 0 ? newTotal : new Prisma.Decimal(0)));
              }
              for (const line of accommodation) {
                const amount = nextAmounts.get(line.id)!;
                if (!amount.equals(line.amount)) {
                  await tx.folioLine.update({ where: { id: line.id }, data: { amount } });
                  summary.accommodationLinesUpdated += 1;
                }
              }
            } else {
              await tx.folioLine.create({
                data: {
                  folioId: folio.id,
                  type: 'ACCOMMODATION',
                  description: `Hébergement · ${nights} nuit${nights > 1 ? 's' : ''}`,
                  amount: newTotal,
                  createdBy: actor.id,
                },
              });
              summary.accommodationLinesUpdated += 1;
            }
            if (folio.invoice) {
              const billed = [...otherLines.map((line) => line.amount), ...[...nextAmounts.values()]]
                .reduce((total, amount) => total.add(amount), new Prisma.Decimal(0))
                .add(accommodation.length === 0 ? newTotal : 0)
                .toDecimalPlaces(2);
              if (!billed.equals(folio.invoice.totalAmount)) {
                await tx.invoice.update({ where: { id: folio.invoice.id }, data: { totalAmount: billed } });
                summary.invoicesUpdated += 1;
              }
            }
          }

          const adjustCashPayment = async (idempotencyKeys: string[], signedAmount: Prisma.Decimal | null) => {
            const payment = await tx.payment.findFirst({ where: { idempotencyKey: { in: idempotencyKeys } } });
            if (!payment) return;
            const previousAmount = payment.amount;
            if (signedAmount === null || signedAmount.isZero()) {
              await tx.payment.delete({ where: { id: payment.id } });
            } else {
              await tx.payment.update({ where: { id: payment.id }, data: { amount: signedAmount } });
            }
            const delta = (signedAmount ?? new Prisma.Decimal(0)).sub(previousAmount);
            if (!delta.isZero()) {
              const session = await tx.cashSession.findUnique({ where: { id: payment.cashSessionId }, select: { expectedCash: true } });
              if (session?.expectedCash != null) {
                await tx.cashSession.update({ where: { id: payment.cashSessionId }, data: { expectedCash: session.expectedCash.add(delta) } });
              }
            }
          };

          const newCommission = newRate.lte(20000) ? new Prisma.Decimal(0) : newRate.lt(25000) ? new Prisma.Decimal(2500) : new Prisma.Decimal(5000);
          const hadCommission = await tx.payment.findFirst({
            where: { idempotencyKey: { in: [`COMMISSION-${reservation.id}`, `HIST-COMMISSION-${reservation.id}`] } },
            select: { id: true },
          });
          if (hadCommission) {
            await adjustCashPayment([`COMMISSION-${reservation.id}`, `HIST-COMMISSION-${reservation.id}`], newCommission.isZero() ? null : newCommission.neg());
            summary.commissionsAdjusted += 1;
          }

          const hadBonus = await tx.payment.findFirst({
            where: { idempotencyKey: { in: [`BONUS-${reservation.id}`, `HIST-BONUS-${reservation.id}`] } },
            select: { id: true },
          });
          if (hadBonus) {
            await adjustCashPayment([`BONUS-${reservation.id}`, `HIST-BONUS-${reservation.id}`], bonusEntitlement.isZero() ? null : bonusEntitlement.neg());
            summary.bonusesAdjusted += 1;
          }
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'DIRECTION_ROOM_RATES_UPDATE',
          result: 'SUCCESS',
          targetId: room.id,
          details: {
            roomNumber: room.number,
            nightlyRateMin: input.nightlyRateMin !== undefined ? input.nightlyRateMin : undefined,
            nightlyRateMax: input.nightlyRateMax !== undefined ? input.nightlyRateMax : undefined,
            siestaRateMin: input.siestaRateMin !== undefined ? input.siestaRateMin : undefined,
            siestaRateMax: input.siestaRateMax !== undefined ? input.siestaRateMax : undefined,
            applyRate: input.applyRate ?? null,
            inputCurrency: configuration.currency,
            scopes: input.scopes ?? [],
            ...summary,
          },
        },
      });

      return { room: { id: room.id, number: room.number }, ...summary };
    });

    return NextResponse.json({ ok: true, ...result });
  });
}
