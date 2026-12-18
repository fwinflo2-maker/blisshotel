import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DEFAULT_BREAKFAST_PRICE_XAF, dateRangesOverlap, isRateOutsideRange, nightlyRatePolicy, REFERRAL_COMMISSION_XAF, siestaEndAt, timeRangesOverlap } from '@/features/reception/domain';
import { db } from '@/server/db';
import { convertFromXaf, convertToXaf } from '@/server/currency';
import { hotelConfiguration } from '@/server/hotel';
import { hotelManagementApi } from '@/server/platform-admin';
import { requireSession, scopeFor } from '@/server/auth';
import { AppError } from '@/server/policy';
import { countNights, hotelDateKey, parseDateOnly, parseHotelDateTime } from '@/server/reception';
import { receptionistBonusEntitlement } from '@/server/receptionist-bonuses';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

type Actor = Awaited<ReturnType<typeof requireSession>>['user'];

/** Direction, ou réceptionniste saisissant ses propres réservations antérieures (selfService). */
async function historicalApi(handler: (actor: Actor, selfService: boolean) => Promise<Response>) {
  try {
    const { user } = await requireSession();
    if (user.platformAdmin || user.role?.code !== 'RECEPTIONIST') return await hotelManagementApi((actor) => handler(actor, false));
    const { permissions } = await scopeFor();
    if (!permissions.includes('reservations.create') || !permissions.includes('payments.collect')) {
      throw new AppError(403, 'Vous n’avez pas le droit d’enregistrer une réservation passée.');
    }
    return await handler(user, true);
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function GET(request: Request) {
  return historicalApi(async (actor, selfService) => {
    const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
    const [configuration, receptionists, rooms, clients, breakfast] = await Promise.all([
      hotelConfiguration(),
      db.user.findMany({
        where: { role: { is: { code: 'RECEPTIONIST' } }, ...(selfService ? { id: actor.id } : {}) },
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, active: true },
      }),
      db.room.findMany({
        where: { active: true },
        orderBy: [{ floor: 'asc' }, { number: 'asc' }],
        include: {
          category: { select: { name: true, capacity: true, nightlyRate: true, siestaRate: true } },
          housekeepingTasks: {
            where: { status: { not: 'COMPLETED' } },
            select: { id: true, title: true, notes: true },
            take: 1,
          },
          statusHistory: {
            where: { nextStatus: 'OUT_OF_SERVICE' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { reason: true, source: true },
          },
        },
      }),
      db.client.findMany({
        where: query ? {
          OR: [
            { name: { contains: query } },
            { phone: { contains: query } },
            { email: { contains: query } },
          ],
        } : {},
        orderBy: { updatedAt: 'desc' },
        take: 30,
        select: { id: true, name: true, phone: true, email: true },
      }),
      db.restaurantMenuItem.findUnique({
        where: { code: 'BREAKFAST_ROOM_NIGHT' },
        select: { active: true, price: true },
      }),
    ]);

    return NextResponse.json({
      currency: configuration.currency,
      checkInTime: configuration.checkInTime,
      checkOutTime: configuration.checkOutTime,
      receptionists,
      rooms: await Promise.all(rooms.map(async (room) => ({
        id: room.id,
        number: room.number,
        floor: room.floor,
        active: room.active,
        capacity: room.capacity ?? room.category.capacity,
        category: room.category.name,
        status: room.status,
        housekeepingStatus: room.housekeepingStatus,
        technicalStatus: room.technicalStatus,
        hasOpenHousekeepingTask: room.housekeepingTasks.length > 0,
        unavailableReason: room.housekeepingTasks[0]
          ? `${room.housekeepingTasks[0].title}${room.housekeepingTasks[0].notes ? ` · ${room.housekeepingTasks[0].notes}` : ''}`
          : room.status === 'OUT_OF_SERVICE'
            ? room.statusHistory[0]?.reason ?? 'Indisponible'
            : room.technicalStatus !== 'OPERATIONAL'
              ? 'Indisponible pour intervention technique'
              : null,
        ...await (async () => {
          const policyInXaf = nightlyRatePolicy(
            (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2),
            (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2),
          );
          const minimum = await convertFromXaf(policyInXaf.minimum, configuration.currency);
          const maximum = await convertFromXaf(policyInXaf.maximum, configuration.currency);
          return {
            defaultNightlyRate: minimum.toFixed(2),
            nightlyRateMin: minimum.toFixed(2),
            nightlyRateMax: maximum.toFixed(2),
          };
        })(),
        ...await (async () => {
          const minimumXaf = room.siestaRateMin ?? room.category.siestaRate;
          const maximumXaf = room.siestaRateMax ?? minimumXaf;
          return {
            siestaRateMin: minimumXaf ? (await convertFromXaf(minimumXaf, configuration.currency)).toFixed(2) : null,
            siestaRateMax: maximumXaf ? (await convertFromXaf(maximumXaf, configuration.currency)).toFixed(2) : null,
          };
        })(),
        breakfastPriceInput: (await convertFromXaf(breakfast?.active ? breakfast.price : DEFAULT_BREAKFAST_PRICE_XAF, configuration.currency)).toFixed(2),
      }))),
      clients,
    });
  });
}

const money = z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/);
const clientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().max(40).optional(),
  email: z.union([z.literal(''), z.string().trim().email().max(191)]).optional(),
  nationality: z.string().trim().max(80).optional(),
  address: z.string().trim().max(255).optional(),
  idType: z.string().trim().max(40).optional(),
  idNumber: z.string().trim().max(80).optional(),
});

const createSchema = z.object({
  receptionistId: z.string().min(1),
  clientId: z.string().min(1).optional(),
  client: clientSchema.optional(),
  roomId: z.string().min(1),
  stayType: z.enum(['OVERNIGHT', 'SIESTA']).default('OVERNIGHT'),
  checkInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkInTime: z.string().regex(/^\d{2}:\d{2}$/),
  checkOutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  checkOutTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  adults: z.number().int().min(1).max(100),
  children: z.number().int().min(0).max(100),
  nightlyRate: money,
  rateReason: z.string().trim().max(500).optional(),
  includeBreakfast: z.boolean().default(false),
  breakfastDays: z.number().int().min(1).max(365).optional(),
  paymentReceived: z.boolean().default(false),
  includeCommission: z.boolean().default(false),
  includeReceptionistBonus: z.boolean().default(false),
  receptionistBonusReason: z.string().trim().max(500).optional(),
  commissionRecipientName: z.union([z.literal(''), z.string().trim().min(2).max(70)]).optional(),
  commissionRecipientPhone: z.union([z.literal(''), z.string().trim().min(6).max(25)]).optional(),
  breakfastName: z.string().trim().min(2).max(160).default('Petit-déjeuner'),
  idempotencyKey: z.string().min(16).max(100),
}).superRefine((value, context) => {
  if (value.stayType === 'OVERNIGHT' && (!value.checkOutDate || !value.checkOutTime)) {
    context.addIssue({ code: 'custom', path: ['checkOutDate'], message: 'Date et heure de départ obligatoires pour une nuitée.' });
  }
  if (value.stayType === 'SIESTA' && (value.includeBreakfast || value.includeCommission || value.includeReceptionistBonus)) {
    context.addIssue({ code: 'custom', path: ['stayType'], message: 'Le petit-déjeuner, la commission et le bonus logement ne s’appliquent pas aux siestes.' });
  }
  if (Boolean(value.clientId) === Boolean(value.client)) {
    context.addIssue({ code: 'custom', path: ['clientId'], message: 'Choisissez un client existant ou renseignez un nouveau client.' });
  }
  if (value.includeCommission && ((!value.commissionRecipientName || value.commissionRecipientName.length < 2) || (!value.commissionRecipientPhone || value.commissionRecipientPhone.length < 6))) {
    context.addIssue({ code: 'custom', path: ['commissionRecipientName'], message: 'Indiquez le nom et le téléphone de la personne qui a apporté le client.' });
  }
});

export async function POST(request: Request) {
  return historicalApi(async (actor, selfService) => {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    // En saisie par la réception : à son propre nom, sans commission ni bonus.
    const parsed = createSchema.safeParse(selfService && body ? {
      ...body,
      receptionistId: actor.id,
      includeCommission: false,
      includeReceptionistBonus: false,
      receptionistBonusReason: 'Réservation passée saisie par la réception',
    } : body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json({ error: issue?.message ?? 'Informations de réservation invalides.' }, { status: 400 });
    }

    const input = parsed.data;
    const configuration = await hotelConfiguration();
    const checkInDate = parseDateOnly(input.checkInDate);
    const today = hotelDateKey(new Date(), configuration.timezone);
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.checkInTime)) {
      throw new AppError(400, 'L’heure d’arrivée est invalide.');
    }
    const checkedInAt = parseHotelDateTime(`${input.checkInDate}T${input.checkInTime}`, configuration.timezone);
    let checkOutDate: Date;
    let checkOutDateKey: string;
    let checkedOutAt: Date;
    let nights = 0;
    if (input.stayType === 'SIESTA') {
      checkedOutAt = siestaEndAt(checkedInAt);
      checkOutDateKey = hotelDateKey(checkedOutAt, configuration.timezone);
      if (checkOutDateKey === input.checkInDate) {
        const nextDay = parseDateOnly(checkOutDateKey);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        checkOutDateKey = nextDay.toISOString().slice(0, 10);
      }
      checkOutDate = parseDateOnly(checkOutDateKey);
    } else {
      if (!input.checkOutDate || !input.checkOutTime) {
        throw new AppError(400, 'Date et heure de départ obligatoires pour une nuitée.');
      }
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.checkOutTime)) {
        throw new AppError(400, 'L’heure de départ est invalide.');
      }
      checkOutDateKey = input.checkOutDate;
      checkOutDate = parseDateOnly(checkOutDateKey);
      nights = countNights(checkInDate, checkOutDate);
      if (nights < 1 || nights > 365) throw new AppError(400, 'Le séjour doit durer de 1 à 365 nuits.');
      checkedOutAt = parseHotelDateTime(`${checkOutDateKey}T${input.checkOutTime}`, configuration.timezone);
    }
    if (hotelDateKey(checkedOutAt, configuration.timezone) > today) {
      throw new AppError(400, 'Une réservation historique doit être terminée à la date du jour ou avant.');
    }
    if (checkedInAt > new Date()) throw new AppError(400, 'Une réservation historique ne peut pas commencer dans le futur.');
    if (checkedOutAt <= checkedInAt) throw new AppError(400, 'La date et l’heure de départ doivent suivre l’arrivée.');
    if (checkedOutAt > new Date()) throw new AppError(400, 'Une réservation historique doit être terminée à la date et à l’heure actuelles ou avant.');

    const inputRate = new Prisma.Decimal(input.nightlyRate);
    if (!inputRate.gt(0)) throw new AppError(400, 'Le tarif par nuit doit être supérieur à zéro.');
    const rate = await convertToXaf(input.nightlyRate, configuration.currency);
    const accommodationAmount = (input.stayType === 'SIESTA' ? rate : rate.mul(nights)).toDecimalPlaces(2);
    const commissionAmount = input.stayType === 'OVERNIGHT' && input.includeCommission
      ? new Prisma.Decimal(REFERRAL_COMMISSION_XAF)
      : new Prisma.Decimal(0);
    const bonusRoom = input.stayType === 'OVERNIGHT' ? await db.room.findUnique({
      where: { id: input.roomId },
      select: { nightlyRateMin: true, nightlyRateMax: true, category: { select: { nightlyRate: true } } },
    }) : null;
    const previewPolicyMaximum = bonusRoom
      ? nightlyRatePolicy(
        (bonusRoom.nightlyRateMin ?? bonusRoom.category.nightlyRate).toFixed(2),
        (bonusRoom.nightlyRateMax ?? bonusRoom.category.nightlyRate).toFixed(2),
      ).maximum
      : null;
    const previewBonus = previewPolicyMaximum
      ? receptionistBonusEntitlement(rate, previewPolicyMaximum)
      : new Prisma.Decimal(0);
    if (bonusRoom) {
      if (previewBonus.gt(0) && !input.includeReceptionistBonus && !input.receptionistBonusReason?.trim()) {
        throw new AppError(400, 'Indiquez le motif de la dérogation si le bonus réceptionniste n’est pas versé.');
      }
      if (input.includeReceptionistBonus && !previewBonus.gt(0)) {
        throw new AppError(400, 'Aucun bonus réceptionniste n’est applicable à ce tarif.');
      }
    }
    if (accommodationAmount.gt('99999999.99')) throw new AppError(400, 'Le montant total dépasse la limite comptable autorisée.');

    try {
      const result = await db.$transaction(async (tx) => {
        const receptionist = await tx.user.findFirst({
          where: { id: input.receptionistId, role: { is: { code: 'RECEPTIONIST' } } },
          select: { id: true, name: true },
        });
        if (!receptionist) throw new AppError(400, 'Le réceptionniste sélectionné est introuvable.');

        const lockedRooms = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM Room WHERE id = ${input.roomId} ${forUpdateClause()}
        `;
        if (!lockedRooms.length) throw new AppError(404, 'Chambre introuvable.');
        const room = await tx.room.findUnique({
          where: { id: input.roomId },
          include: { category: { select: { name: true, capacity: true, nightlyRate: true, siestaRate: true } } },
        });
        if (!room) throw new AppError(404, 'Chambre introuvable.');
        if (!room.active) throw new AppError(409, 'Cette chambre est désactivée.');
        if (room.status === 'OUT_OF_SERVICE' || room.technicalStatus !== 'OPERATIONAL') {
          throw new AppError(409, 'Cette chambre n’est pas disponible.');
        }
        if (!input.paymentReceived) {
          const activeStay = await tx.stay.findFirst({
            where: { roomId: room.id, checkedOutAt: null },
            select: { id: true },
          });
          if (room.status === 'OCCUPIED' || activeStay) {
            throw new AppError(409, 'Cette chambre est déjà occupée et ne peut pas être attribuée à un séjour en cours.');
          }
        }

        const capacity = room.capacity ?? room.category.capacity;
        if (capacity !== null && input.adults + input.children > capacity) {
          throw new AppError(400, 'Le nombre d’occupants dépasse la capacité de la chambre.');
        }
        const reservations = await tx.reservation.findMany({
          where: {
            roomId: room.id,
            status: { not: 'CANCELLED' },
            OR: [
              { checkInDate: { lt: checkOutDate }, checkOutDate: { gt: checkInDate } },
              { plannedCheckInAt: { lt: checkedOutAt }, plannedCheckOutAt: { gt: checkedInAt } },
              { status: 'CHECKED_IN', stay: { is: { checkedOutAt: null } } },
            ],
          },
          select: {
            reference: true,
            status: true,
            checkInDate: true,
            checkOutDate: true,
            plannedCheckInAt: true,
            plannedCheckOutAt: true,
            stay: { select: { checkedInAt: true, expectedCheckOutAt: true, checkedOutAt: true } },
          },
        });
        const conflict = reservations.find((reservation) => {
          const activeStayStart = reservation.stay?.checkedInAt;
          if (reservation.status === 'CHECKED_IN' && !reservation.stay?.checkedOutAt
            && (!activeStayStart || activeStayStart < checkedOutAt)) return true;
          const existingStart = reservation.status === 'CHECKED_IN'
            ? reservation.stay?.checkedInAt
            : reservation.plannedCheckInAt;
          const existingEnd = reservation.status === 'CHECKED_IN'
            ? reservation.stay?.expectedCheckOutAt
            : reservation.plannedCheckOutAt;
          if (existingStart && existingEnd) {
            return timeRangesOverlap(checkedInAt, checkedOutAt, existingStart, existingEnd);
          }
          return dateRangesOverlap(
            reservation.checkInDate.toISOString().slice(0, 10),
            reservation.checkOutDate.toISOString().slice(0, 10),
            input.checkInDate,
            checkOutDateKey,
          );
        });
        if (conflict) throw new AppError(409, `La chambre est déjà associée à la réservation ${conflict.reference} sur ces dates.`);

        if (input.stayType === 'SIESTA') {
          const minimum = room.siestaRateMin ?? room.category.siestaRate;
          const maximum = room.siestaRateMax ?? minimum;
          if (!minimum) throw new AppError(409, 'Aucun tarif de sieste n’est configuré pour cette chambre.');
          if (rate.lt(minimum) || (maximum && rate.gt(maximum))) {
            throw new AppError(400, minimum.eq(maximum ?? minimum)
              ? `Le tarif de sieste doit être exactement ${minimum.toFixed(2)} XAF.`
              : `Le tarif de sieste doit être compris entre ${minimum.toFixed(2)} et ${maximum!.toFixed(2)} XAF.`);
          }
        }
        const ratePolicy = nightlyRatePolicy(
          (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2),
          (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2),
        );
        const rateReason = input.rateReason?.trim() || null;
        if (input.stayType === 'OVERNIGHT' && isRateOutsideRange(rate.toFixed(2), ratePolicy.minimum, ratePolicy.maximum) && !rateReason) {
          throw new AppError(400, 'Une justification est obligatoire pour un tarif hors de la fourchette de la chambre.');
        }
        const bonusEntitlement = input.stayType === 'OVERNIGHT'
          ? receptionistBonusEntitlement(rate, ratePolicy.maximum)
          : new Prisma.Decimal(0);
        const bonusReason = bonusEntitlement.gt(0) && !input.includeReceptionistBonus
          ? input.receptionistBonusReason!.trim()
          : null;
        if (bonusEntitlement.gt(0) && !input.includeReceptionistBonus && !input.receptionistBonusReason?.trim()) {
          throw new AppError(400, 'Indiquez le motif de la dérogation si le bonus réceptionniste n’est pas versé.');
        }
        if (input.includeReceptionistBonus && !bonusEntitlement.gt(0)) {
          throw new AppError(400, 'Aucun bonus réceptionniste n’est applicable à ce tarif.');
        }
        const breakfastItem = input.includeBreakfast
          ? await tx.restaurantMenuItem.findUnique({ where: { code: 'BREAKFAST_ROOM_NIGHT' } })
          : null;
        const breakfastUnitPrice = breakfastItem?.active
          ? breakfastItem.price
          : new Prisma.Decimal(DEFAULT_BREAKFAST_PRICE_XAF);
        const requestedBreakfastDays = input.includeBreakfast && input.stayType === 'OVERNIGHT' ? input.breakfastDays ?? nights : 0;
        if (requestedBreakfastDays > nights) {
          throw new AppError(400, 'Le nombre de jours de petit-déjeuner ne peut pas dépasser le nombre de nuits du séjour.');
        }
        const breakfastPrice = requestedBreakfastDays > 0
          ? breakfastUnitPrice.mul(requestedBreakfastDays)
          : new Prisma.Decimal(0);
        const totalAmount = accommodationAmount.add(breakfastPrice).toDecimalPlaces(2);
        if (totalAmount.gt('99999999.99')) throw new AppError(400, 'Le montant total dépasse la limite comptable autorisée.');

        // Le dossier reste au nom de son auteur ; il revient au réceptionniste seulement si la direction lui accorde le bonus.
        const bonusGranted = input.includeReceptionistBonus && bonusEntitlement.gt(0);
        const isNewClient = !input.clientId;
        const client = input.clientId
          ? await tx.client.findUnique({ where: { id: input.clientId }, select: { id: true, name: true } })
          : await tx.client.create({
            data: {
              name: input.client!.name,
              phone: input.client!.phone || null,
              email: input.client!.email || null,
              nationality: input.client!.nationality || null,
              address: input.client!.address || null,
              idType: input.client!.idType || null,
              idNumber: input.client!.idNumber || null,
              createdBy: actor.id,
              createdByName: actor.name,
              createdAt: checkedOutAt,
            },
            select: { id: true, name: true },
          });
        if (!client) throw new AppError(404, 'Client introuvable.');

        const reference = `BH-H-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;
        const recordedAt = new Date();
        const reservation = await tx.reservation.create({
          data: {
            clientId: client.id,
            roomId: room.id,
            reference,
            idempotencyKey: input.idempotencyKey,
            status: input.paymentReceived ? 'CHECKED_OUT' : 'CHECKED_IN',
            stayType: input.stayType,
            checkInDate,
            checkOutDate,
            plannedCheckInAt: checkedInAt,
            plannedCheckOutAt: checkedOutAt,
            adults: input.adults,
            children: input.children,
            nightlyRate: rate,
            inputNightlyRate: inputRate,
            inputCurrency: configuration.currency,
            rateReason,
            receptionistBonusEligible: bonusEntitlement.isZero() || input.includeReceptionistBonus,
            receptionistBonusReason: bonusReason,
            totalAmount,
            createdBy: bonusGranted ? receptionist.id : actor.id,
            createdByName: bonusGranted && actor.id !== receptionist.id ? `${receptionist.name} (saisie : ${actor.name})`.slice(0, 160) : actor.name,
            checkedInAt,
            checkedOutAt: input.paymentReceived ? checkedOutAt : null,
            createdAt: checkedOutAt,
            stay: {
              create: {
                roomId: room.id,
                checkedInAt,
                checkInRecordedAt: recordedAt,
                expectedCheckOutAt: checkedOutAt,
                ...(input.paymentReceived ? { checkedOutAt, checkOutRecordedAt: recordedAt, checkedOutBy: actor.id } : {}),
                checkedInBy: actor.id,
              },
            },
            folio: {
              create: {
                lines: {
                  create: [
                    {
                      type: 'ACCOMMODATION',
                      description: input.stayType === 'SIESTA'
                        ? 'Sieste historique · 3 h 30'
                        : `Hébergement historique · ${nights} nuit${nights > 1 ? 's' : ''}`,
                      amount: accommodationAmount,
                      createdBy: actor.id,
                      createdAt: checkedOutAt,
                    },
                    ...(breakfastPrice.gt(0) ? [{
                      type: 'SERVICE' as const,
                      description: input.breakfastName,
                      amount: breakfastPrice,
                      createdBy: actor.id,
                      createdAt: checkedOutAt,
                    }] : []),
                  ],
                },
              },
            },
          },
          select: { id: true, reference: true, folio: { select: { id: true } } },
        });
        if (!input.paymentReceived) {
          await tx.room.update({ where: { id: room.id }, data: { status: 'OCCUPIED' } });
        }

        if (commissionAmount.gt(0) || input.paymentReceived) {
          // La direction n'écrit jamais dans la caisse ouverte d'un réceptionniste.
          const [cashMethod, openCashSession] = await Promise.all([
            tx.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } }),
            selfService ? tx.cashSession.findFirst({ where: { userId: actor.id, status: 'OPEN' }, select: { id: true } }) : null,
          ]);
          if (!cashMethod) throw new AppError(409, 'Le moyen de paiement Espèces n’est pas configuré.');
          if (selfService && !openCashSession) throw new AppError(409, 'Ouvrez votre caisse avant d’enregistrer l’encaissement.');
          // Saisie par la direction : l'encaissement revient au réceptionniste choisi (sa caisse historique, jamais sa caisse ouverte).
          const cashOwnerId = selfService ? actor.id : receptionist.id;
          const historicalCashSession = openCashSession ?? await tx.cashSession.create({
            data: {
              userId: cashOwnerId,
              status: 'CLOSED',
              openingAmount: new Prisma.Decimal(0),
              countedAmount: new Prisma.Decimal(0),
              expectedCash: new Prisma.Decimal(0),
              variance: new Prisma.Decimal(0),
              openedAt: checkedOutAt,
              closedAt: checkedOutAt,
              shiftType: null,
            },
            select: { id: true },
          });
          const cashSession = historicalCashSession;
          if (commissionAmount.gt(0)) {
            await tx.payment.create({ data: {
              cashSessionId: cashSession.id,
              paymentMethodId: cashMethod.id,
              receivedBy: cashOwnerId,
              idempotencyKey: `HIST-COMMISSION-${reservation.id}`,
              amount: commissionAmount.neg(),
              description: `Commission réservation ${reservation.reference} · Bénéficiaire: ${input.commissionRecipientName} · Tél: ${input.commissionRecipientPhone}`,
              reference: reservation.reference,
              createdAt: checkedOutAt,
            } });
          }
          if (input.paymentReceived && reservation.folio) {
            await tx.payment.create({ data: {
              folioId: reservation.folio.id,
              cashSessionId: cashSession.id,
              paymentMethodId: cashMethod.id,
              receivedBy: cashOwnerId,
              idempotencyKey: `HIST-PAYMENT-${reservation.id}`,
              amount: totalAmount,
              description: `Règlement du séjour ${reservation.reference} (saisie historique)`,
              reference: reservation.reference,
              // Reçu par la réception : l’argent entre aujourd’hui dans sa caisse.
              createdAt: selfService ? recordedAt : checkedOutAt,
            } });
          }
        }

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'RECEPTION_RESERVATION_CREATE',
            result: 'SUCCESS',
            targetId: reservation.id,
            createdAt: checkedOutAt,
            details: {
              source: 'HISTORICAL_ENTRY',
              enteredByActorId: actor.id,
              reference,
              roomId: room.id,
              checkInDate: input.checkInDate,
              checkOutDate: checkOutDateKey,
              stayType: input.stayType,
            },
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'RECEPTION_STAY_CHECK_OUT',
            result: 'SUCCESS',
            targetId: reservation.id,
            createdAt: checkedOutAt,
            details: {
              source: 'HISTORICAL_ENTRY',
              enteredByActorId: actor.id,
              reference,
              checkedOutAt: checkedOutAt.toISOString(),
            },
          },
        });
        if (isNewClient) {
          await tx.auditLog.create({
            data: {
              actorId: actor.id,
              action: 'RECEPTION_CLIENT_CREATE',
              result: 'SUCCESS',
              targetId: client.id,
              createdAt: checkedOutAt,
              details: {
                source: 'HISTORICAL_ENTRY',
                enteredByActorId: actor.id,
                clientName: client.name,
              },
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'PLATFORM_HISTORICAL_RESERVATION_CREATE',
            result: 'SUCCESS',
            targetId: reservation.id,
            createdAt: checkedOutAt,
            details: {
              reference,
              receptionistId: receptionist.id,
              receptionistName: receptionist.name,
              clientId: client.id,
              roomId: room.id,
              checkInDate: input.checkInDate,
              checkOutDate: checkOutDateKey,
              stayType: input.stayType,
              nights,
              totalAmountXaf: totalAmount.toFixed(2),
              inputCurrency: configuration.currency,
              breakfastAmount: breakfastPrice.toFixed(2),
              paymentReceived: input.paymentReceived,
              commissionDeductedFromCash: commissionAmount.toFixed(2),
              receptionistBonusEntitlement: bonusEntitlement.toFixed(2),
              receptionistBonusToSettleByManagement: input.includeReceptionistBonus && bonusEntitlement.gt(0) ? bonusEntitlement.toFixed(2) : '0.00',
              receptionistBonusReason: bonusReason,
              ...(input.includeCommission ? {
                commissionRecipientName: input.commissionRecipientName,
                commissionRecipientPhone: input.commissionRecipientPhone,
              } : {}),
            },
          },
        });

        return { ...reservation, receptionistName: receptionist.name, clientName: client.name, roomNumber: room.number };
      });

      return NextResponse.json({ reservation: result }, { status: 201 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(409, 'Cette saisie a déjà été enregistrée. Actualisez la page avant de réessayer.');
      }
      throw error;
    }
  });
}
