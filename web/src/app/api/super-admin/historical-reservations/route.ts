import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isRateOutsideRange, nightlyRatePolicy } from '@/features/reception/domain';
import { db } from '@/server/db';
import { convertFromXaf, convertToXaf } from '@/server/currency';
import { hotelConfiguration } from '@/server/hotel';
import { hotelManagementApi } from '@/server/platform-admin';
import { AppError } from '@/server/policy';
import { countNights, hotelDateKey, parseDateOnly, parseHotelDateTime } from '@/server/reception';
import { receptionistBonusEntitlement } from '@/server/receptionist-bonuses';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

export async function GET(request: Request) {
  return hotelManagementApi(async () => {
    const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
    const [configuration, receptionists, rooms, clients, breakfast] = await Promise.all([
      hotelConfiguration(),
      db.user.findMany({
        where: { role: { is: { code: 'RECEPTIONIST' } } },
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, active: true },
      }),
      db.room.findMany({
        where: { active: true },
        orderBy: [{ floor: 'asc' }, { number: 'asc' }],
        include: {
          category: { select: { name: true, capacity: true, nightlyRate: true } },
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
        breakfastPriceInput: breakfast?.active
          ? (await convertFromXaf(breakfast.price, configuration.currency)).toFixed(2)
          : null,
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
  checkInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkInTime: z.string().regex(/^\d{2}:\d{2}$/),
  checkOutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOutTime: z.string().regex(/^\d{2}:\d{2}$/),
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
  if (Boolean(value.clientId) === Boolean(value.client)) {
    context.addIssue({ code: 'custom', path: ['clientId'], message: 'Choisissez un client existant ou renseignez un nouveau client.' });
  }
  if (value.includeCommission && ((!value.commissionRecipientName || value.commissionRecipientName.length < 2) || (!value.commissionRecipientPhone || value.commissionRecipientPhone.length < 6))) {
    context.addIssue({ code: 'custom', path: ['commissionRecipientName'], message: 'Indiquez le nom et le téléphone de la personne qui a apporté le client.' });
  }
});

export async function POST(request: Request) {
  return hotelManagementApi(async (actor) => {
    const parsed = createSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json({ error: issue?.message ?? 'Informations de réservation invalides.' }, { status: 400 });
    }

    const input = parsed.data;
    const configuration = await hotelConfiguration();
    const checkInDate = parseDateOnly(input.checkInDate);
    const checkOutDate = parseDateOnly(input.checkOutDate);
    const nights = countNights(checkInDate, checkOutDate);
    if (nights < 1 || nights > 365) throw new AppError(400, 'Le séjour doit durer de 1 à 365 nuits.');
    const today = hotelDateKey(new Date(), configuration.timezone);
    if (input.checkOutDate > today) throw new AppError(400, 'Une réservation historique doit être terminée à la date du jour ou avant.');

    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.checkInTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.checkOutTime)) {
      throw new AppError(400, 'Une heure d’arrivée ou de départ est invalide.');
    }
    const checkedInAt = parseHotelDateTime(`${input.checkInDate}T${input.checkInTime}`, configuration.timezone);
    const checkedOutAt = parseHotelDateTime(`${input.checkOutDate}T${input.checkOutTime}`, configuration.timezone);
    if (checkedOutAt <= checkedInAt) throw new AppError(400, 'La date et l’heure de départ doivent suivre l’arrivée.');
    if (checkedOutAt > new Date()) throw new AppError(400, 'Une réservation historique doit être terminée à la date et à l’heure actuelles ou avant.');

    const inputRate = new Prisma.Decimal(input.nightlyRate);
    if (!inputRate.gt(0)) throw new AppError(400, 'Le tarif par nuit doit être supérieur à zéro.');
    const rate = await convertToXaf(input.nightlyRate, configuration.currency);
    const accommodationAmount = rate.mul(nights).toDecimalPlaces(2);
    const commissionAmount = input.includeCommission
      ? new Prisma.Decimal(rate.lte(20000) ? 0 : rate.lt(25000) ? 2500 : 5000)
      : new Prisma.Decimal(0);
    const bonusRoom = await db.room.findUnique({
      where: { id: input.roomId },
      select: { nightlyRateMin: true, nightlyRateMax: true, category: { select: { nightlyRate: true } } },
    });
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
          include: { category: { select: { name: true, capacity: true, nightlyRate: true } } },
        });
        if (!room) throw new AppError(404, 'Chambre introuvable.');
        if (!room.active) throw new AppError(409, 'Cette chambre est désactivée.');
        if (room.status === 'OUT_OF_SERVICE' || room.technicalStatus !== 'OPERATIONAL') {
          throw new AppError(409, 'Cette chambre n’est pas disponible.');
        }

        const capacity = room.capacity ?? room.category.capacity;
        if (capacity !== null && input.adults + input.children > capacity) {
          throw new AppError(400, 'Le nombre d’occupants dépasse la capacité de la chambre.');
        }
        const conflict = await tx.reservation.findFirst({
          where: {
            roomId: room.id,
            status: { not: 'CANCELLED' },
            checkInDate: { lt: checkOutDate },
            checkOutDate: { gt: checkInDate },
          },
          select: { reference: true },
        });
        if (conflict) throw new AppError(409, `La chambre est déjà associée à la réservation ${conflict.reference} sur ces dates.`);

        const ratePolicy = nightlyRatePolicy(
          (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2),
          (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2),
        );
        const rateReason = input.rateReason?.trim() || null;
        if (isRateOutsideRange(rate.toFixed(2), ratePolicy.minimum, ratePolicy.maximum) && !rateReason) {
          throw new AppError(400, 'Une justification est obligatoire pour un tarif hors de la fourchette de la chambre.');
        }
        const bonusEntitlement = receptionistBonusEntitlement(rate, ratePolicy.maximum);
        const bonusAmount = input.includeReceptionistBonus ? bonusEntitlement : new Prisma.Decimal(0);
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
        if (input.includeBreakfast && !breakfastItem?.active) {
          throw new AppError(409, 'Le petit-déjeuner est actuellement indisponible. Contactez le restaurant.');
        }
        const requestedBreakfastDays = input.includeBreakfast ? input.breakfastDays ?? nights : 0;
        if (requestedBreakfastDays > nights) {
          throw new AppError(400, 'Le nombre de jours de petit-déjeuner ne peut pas dépasser le nombre de nuits du séjour.');
        }
        const breakfastPrice = breakfastItem?.active && requestedBreakfastDays > 0
          ? new Prisma.Decimal(breakfastItem.price).mul(requestedBreakfastDays)
          : new Prisma.Decimal(0);
        const totalAmount = accommodationAmount.add(breakfastPrice).toDecimalPlaces(2);
        if (totalAmount.gt('99999999.99')) throw new AppError(400, 'Le montant total dépasse la limite comptable autorisée.');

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
              createdBy: receptionist.id,
              createdByName: receptionist.name,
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
            status: 'CHECKED_OUT',
            stayType: 'OVERNIGHT',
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
            createdBy: receptionist.id,
            createdByName: receptionist.name,
            checkedInAt,
            checkedOutAt,
            createdAt: checkedOutAt,
            stay: {
              create: {
                roomId: room.id,
                checkedInAt,
                checkInRecordedAt: recordedAt,
                expectedCheckOutAt: checkedOutAt,
                checkedOutAt,
                checkOutRecordedAt: recordedAt,
                checkedInBy: receptionist.id,
                checkedOutBy: receptionist.id,
              },
            },
            folio: {
              create: {
                lines: {
                  create: [
                    {
                      type: 'ACCOMMODATION',
                      description: `Hébergement historique · ${nights} nuit${nights > 1 ? 's' : ''}`,
                      amount: accommodationAmount,
                      createdBy: receptionist.id,
                      createdAt: checkedOutAt,
                    },
                    ...(breakfastPrice.gt(0) ? [{
                      type: 'SERVICE' as const,
                      description: input.breakfastName,
                      amount: breakfastPrice,
                      createdBy: receptionist.id,
                      createdAt: checkedOutAt,
                    }] : []),
                  ],
                },
              },
            },
          },
          select: { id: true, reference: true, folio: { select: { id: true } } },
        });

        if (commissionAmount.gt(0) || bonusAmount.gt(0) || input.paymentReceived) {
          const [cashMethod, openCashSession] = await Promise.all([
            tx.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } }),
            tx.cashSession.findFirst({ where: { userId: receptionist.id, status: 'OPEN' }, select: { id: true } }),
          ]);
          if (!cashMethod) throw new AppError(409, 'Le moyen de paiement Espèces n’est pas configuré.');
          const historicalCashSession = openCashSession ?? await tx.cashSession.create({
            data: {
              userId: receptionist.id,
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
              receivedBy: receptionist.id,
              idempotencyKey: `HIST-COMMISSION-${reservation.id}`,
              amount: commissionAmount.neg(),
              description: `Commission réservation ${reservation.reference} · Bénéficiaire: ${input.commissionRecipientName} · Tél: ${input.commissionRecipientPhone}`,
              reference: reservation.reference,
              createdAt: checkedOutAt,
            } });
          }
          if (bonusAmount.gt(0)) {
            await tx.payment.create({ data: {
              cashSessionId: cashSession.id,
              paymentMethodId: cashMethod.id,
              receivedBy: receptionist.id,
              idempotencyKey: `HIST-BONUS-${reservation.id}`,
              amount: bonusAmount.neg(),
              description: `Bonus reception ${reservation.reference} | Destinataire: ${receptionist.name}`,
              reference: reservation.reference,
              createdAt: checkedOutAt,
            } });
          }
          if (input.paymentReceived && reservation.folio) {
            await tx.payment.create({ data: {
              folioId: reservation.folio.id,
              cashSessionId: cashSession.id,
              paymentMethodId: cashMethod.id,
              receivedBy: receptionist.id,
              idempotencyKey: `HIST-PAYMENT-${reservation.id}`,
              amount: totalAmount,
              description: `Règlement du séjour ${reservation.reference} (saisie historique)`,
              reference: reservation.reference,
              createdAt: checkedOutAt,
            } });
          }
        }

        await tx.auditLog.create({
          data: {
            actorId: receptionist.id,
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
              checkOutDate: input.checkOutDate,
            },
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: receptionist.id,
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
              actorId: receptionist.id,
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
              checkOutDate: input.checkOutDate,
              nights,
              totalAmountXaf: totalAmount.toFixed(2),
              inputCurrency: configuration.currency,
              breakfastAmount: breakfastPrice.toFixed(2),
              paymentReceived: input.paymentReceived,
              commissionDeductedFromCash: commissionAmount.toFixed(2),
              receptionistBonusEntitlement: bonusEntitlement.toFixed(2),
              receptionistBonusDeductedFromCash: bonusAmount.toFixed(2),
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
