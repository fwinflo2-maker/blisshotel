import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError, type Scope } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { countNights, hotelDateKey, lockAndCheckRoom, notifyReceptionStaff, parseDateOnly, parseHotelDateTime } from '@/server/reception';
import { Prisma } from '@prisma/client';
import { isRateOutsideRange, nightlyRatePolicy, REFERRAL_COMMISSION_XAF, siestaEndAt } from '@/features/reception/domain';
import { receptionistBonusEntitlement } from '@/server/receptionist-bonuses';
import { breakfastDaysFor, breakfastUnitPrice, commissionKey, findBreakfastLine, parseCommissionDescription } from '@/server/reservation-edit';
import { convertToXaf } from '@/server/currency';
import { applyFolioCorrection } from '@/server/folio-correction';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const updateSchema = z.object({
  action: z.enum(['update', 'extend', 'occupants', 'move']).default('update'),
  roomId: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
  checkInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  checkOutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  agreedRate: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/).optional(),
  rateReason: z.string().trim().max(500).optional(),
  adults: z.number().int().min(1).max(2147483647).optional(),
  children: z.number().int().min(0).max(2147483647).optional(),
  stayType: z.enum(['SIESTA', 'OVERNIGHT']).optional(),
  checkInTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  includeBreakfast: z.boolean().optional(),
  breakfastDays: z.number().int().min(1).max(365).optional(),
  breakfastName: z.string().trim().min(2).max(160).optional(),
  includeCommission: z.boolean().optional(),
  commissionRecipientName: z.string().trim().min(2).max(70).optional(),
  commissionRecipientPhone: z.string().trim().min(6).max(25).optional(),
  includeReceptionistBonus: z.boolean().optional(),
  // Chaîne vide : retirer la commerciale.
  salesAgentName: z.union([z.literal(''), z.string().trim().min(2).max(70)]).optional(),
  salesAgentPhone: z.union([z.literal(''), z.string().trim().min(6).max(25)]).optional(),
  receptionistBonusReason: z.string().trim().max(500).optional(),
}).refine((value) => value.action === 'extend'
  ? Boolean(value.checkOutDate) && !value.roomId && !value.clientId && !value.checkInDate && value.adults === undefined && value.children === undefined
  : value.action === 'occupants'
    ? value.adults !== undefined && value.children !== undefined && !value.roomId && !value.clientId && !value.checkInDate && !value.checkOutDate
    : value.action === 'move'
      ? Boolean(value.roomId) && !value.clientId && !value.checkInDate && !value.checkOutDate && value.adults === undefined && value.children === undefined
  : Boolean(value.roomId || value.clientId || value.checkInDate || value.checkOutDate || value.agreedRate || value.adults !== undefined || value.children !== undefined));

// Valeurs d'enregistrement d'une réservation, pour préremplir le formulaire de modification.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const scope = await authorizedScope('reservations.update');
    const { id } = await params;
    const configuration = await hotelConfiguration();
    const reservation = await db.reservation.findUnique({ where: { id }, include: { folio: { select: { id: true } } } });
    if (!reservation) throw new AppError(404, 'Réservation introuvable.');
    if (scope.roleCode === 'HOTEL_ADMIN' && (!reservation.roomId || !(await db.room.findFirst({ where: { id: reservation.roomId, assignedHotelAdminId: scope.userId }, select: { id: true } })))) {
      throw new AppError(404, 'Réservation introuvable dans votre périmètre de chambres.');
    }
    const breakfast = reservation.folio ? await findBreakfastLine(db, id, reservation.folio.id) : null;
    const commission = await db.payment.findFirst({ where: { idempotencyKey: commissionKey(id) }, select: { description: true } });
    const rate = reservation.inputNightlyRate && (reservation.inputCurrency ?? 'XAF') === configuration.currency
      ? reservation.inputNightlyRate
      : configuration.currency === 'XAF' ? reservation.nightlyRate : null;
    return NextResponse.json({
      details: {
        stayType: reservation.stayType,
        checkInTime: reservation.stayType === 'SIESTA' && reservation.plannedCheckInAt
          ? new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: configuration.timezone }).format(reservation.plannedCheckInAt)
          : '',
        agreedRate: rate && rate.gt(0) ? rate.toFixed(2) : '',
        rateReason: reservation.rateReason ?? '',
        includeBreakfast: Boolean(breakfast),
        breakfastDays: breakfast ? await breakfastDaysFor(db, breakfast.amount, reservation.checkInDate, reservation.checkOutDate) : 1,
        breakfastName: breakfast?.description ?? 'Petit-déjeuner',
        commission: commission ? parseCommissionDescription(commission.description) : null,
        salesAgentName: reservation.salesAgentName ?? '',
        salesAgentPhone: reservation.salesAgentPhone ?? '',
        includeReceptionistBonus: reservation.receptionistBonusEligible,
        receptionistBonusReason: reservation.receptionistBonusReason ?? '',
      },
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * Commerciale et commission apporteur : une fois la commission sortie de caisse,
 * seuls le nom et le téléphone du bénéficiaire restent corrigeables.
 */
async function syncReservationAgentAndCommission(
  tx: Prisma.TransactionClient,
  scope: Scope,
  reservation: { id: string; reference: string; stayType: 'SIESTA' | 'OVERNIGHT' },
  agent: { salesAgentName: string | null; salesAgentPhone: string | null },
  input: {
    includeCommission?: boolean;
    commissionRecipientName?: string;
    commissionRecipientPhone?: string;
  },
) {
  const commission = await tx.payment.findFirst({ where: { idempotencyKey: commissionKey(reservation.id) } });
  if (commission && input.includeCommission === false) {
    throw new AppError(409, 'La commission a déjà été sortie de la caisse ; elle ne peut pas être retirée ici.');
  }
  const salesAgentName = agent.salesAgentName;
  const salesAgentPhone = agent.salesAgentPhone;
  if (Boolean(salesAgentName) !== Boolean(salesAgentPhone)) {
    throw new AppError(400, 'Indiquez le nom et le téléphone de la commerciale.');
  }
  if (salesAgentName && (commission || input.includeCommission)) {
    throw new AppError(409, 'Une commission en caisse et une commerciale ne peuvent pas être associées à la même réservation.');
  }
  if (!input.includeCommission) return;
  if (!input.commissionRecipientName || !input.commissionRecipientPhone) {
    throw new AppError(400, 'Indiquez le nom et le téléphone de la personne qui a apporté le client.');
  }
  const description = `Commission réservation ${reservation.reference} · Bénéficiaire: ${input.commissionRecipientName} · Tél: ${input.commissionRecipientPhone}`;
  if (commission) {
    await tx.payment.update({ where: { id: commission.id }, data: { description } });
    return;
  }
  if (reservation.stayType !== 'OVERNIGHT') throw new AppError(400, 'La commission est disponible uniquement avec une chambre en nuitée.');
  const cashMethod = await tx.paymentMethod.findFirst({ where: { code: 'CASH', active: true }, select: { id: true } });
  const cashSession = await tx.cashSession.findFirst({ where: { userId: scope.userId, status: 'OPEN' }, select: { id: true } });
  if (!cashMethod || !cashSession) throw new AppError(409, 'Une caisse de réception ouverte est nécessaire pour débiter la commission.');
  await tx.payment.create({ data: {
    cashSessionId: cashSession.id,
    paymentMethodId: cashMethod.id,
    receivedBy: scope.userId,
    idempotencyKey: commissionKey(reservation.id),
    amount: new Prisma.Decimal(REFERRAL_COMMISSION_XAF).neg(),
    description,
    reference: reservation.reference,
  } });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Modification de réservation invalide.' }, { status: 400 });
    const { action, ...changes } = parsed.data;
    const scope = await authorizedScope(action === 'update' || action === 'move' ? 'reservations.update' : 'stays.extend');
    const { id } = await params;
    const configuration = await hotelConfiguration();
    const currentRate = changes.agreedRate
      ? await db.reservation.findUnique({
        where: { id },
        select: { nightlyRate: true, inputNightlyRate: true, inputCurrency: true },
      })
      : null;
    if (changes.agreedRate && !currentRate) throw new AppError(404, 'Réservation introuvable.');
    const agreedRateIsUnchanged = Boolean(currentRate && changes.agreedRate
      && (currentRate.inputNightlyRate ?? currentRate.nightlyRate).equals(changes.agreedRate)
      && (currentRate.inputCurrency ?? 'XAF') === configuration.currency);
    const convertedAgreedRate = changes.agreedRate
      ? agreedRateIsUnchanged && currentRate
        ? currentRate.nightlyRate
        : await convertToXaf(changes.agreedRate, configuration.currency)
      : null;
    const reservation = await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Reservation WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Réservation introuvable.');
      const before = await tx.reservation.findFirst({
        where: { id },
        include: {
          room: { include: { category: true } },
          folio: { include: { payments: { select: { amount: true } }, invoice: true } },
          stay: true,
        },
      });
      if (!before) throw new AppError(404, 'Réservation introuvable dans cet établissement.');
      if (scope.roleCode === 'HOTEL_ADMIN' && (!before.roomId || !(await tx.room.findFirst({ where: { id: before.roomId, assignedHotelAdminId: scope.userId }, select: { id: true } })))) {
        throw new AppError(404, 'Réservation introuvable dans votre périmètre de chambres.');
      }
      let folio = before.folio;
      if (action !== 'occupants' && action !== 'move' && folio) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM Folio WHERE id = ${folio.id} ${forUpdateClause()}
        `;
        folio = await tx.folio.findFirst({
          where: { id: folio.id },
          include: { payments: { select: { amount: true } }, invoice: true },
        });
      }

      if (action === 'occupants') {
        if (before.status !== 'CHECKED_IN' || !before.room || changes.adults === undefined || changes.children === undefined) {
          throw new AppError(409, 'Les occupants ne peuvent être modifiés que pendant un séjour en cours.');
        }
        if (before.room.category.capacity !== null && changes.adults + changes.children > before.room.category.capacity) {
          throw new AppError(400, 'Le nombre d\u2019occupants dépasse la capacité de la chambre.');
        }
        const updated = await tx.reservation.update({
          where: { id },
          data: { adults: changes.adults, children: changes.children },
        });
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: 'RECEPTION_STAY_OCCUPANTS_UPDATE',
            result: 'SUCCESS',
            targetId: id,
            details: {
              before: { adults: before.adults, children: before.children },
              after: { adults: updated.adults, children: updated.children },
            },
          },
        });
        return { id: updated.id, adults: updated.adults, children: updated.children };
      }

      if (action === 'extend') {
        if (before.status !== 'CHECKED_IN' || !before.roomId || !before.room || !folio || !changes.checkOutDate) {
          throw new AppError(409, 'Seul un séjour en cours peut être prolongé.');
        }
        if (before.stayType === 'SIESTA') {
          throw new AppError(409, 'La prolongation d’une sieste nécessite un tarif dédié configuré par l’administration.');
        }
        const departureAt = before.stay?.expectedCheckOutAt ?? before.plannedCheckOutAt;
        const overdue = Boolean(departureAt && new Date() > departureAt);
        if (folio.invoice && !overdue) throw new AppError(409, 'La facture est émise. Une correction autorisée est requise.');
        if (!configuration.checkOutTime) throw new AppError(409, 'L’heure conventionnelle de départ doit être configurée.');
        const checkOutDate = parseDateOnly(changes.checkOutDate);
        const plannedCheckOutAt = parseHotelDateTime(`${changes.checkOutDate}T${configuration.checkOutTime}`, configuration.timezone);
        const previousCheckOut = before.checkOutDate;
        if (checkOutDate.getTime() === previousCheckOut.getTime()) throw new AppError(400, 'La date de départ est inchangée.');
        const totalNights = countNights(before.checkInDate, checkOutDate);
        if (totalNights < 1 || totalNights > 365 || hotelDateKey(new Date(), configuration.timezone) >= checkOutDate.toISOString().slice(0, 10)) {
          throw new AppError(400, 'La nouvelle date de départ est invalide.');
        }
        if (checkOutDate < previousCheckOut) {
          // Raccourcissement : le folio est recalculé au tarif en vigueur, le trop-perçu sort de la caisse.
          const result = await applyFolioCorrection(tx, scope, {
            folioId: folio.id,
            lines: [],
            stay: { nights: totalNights, nightlyRate: before.nightlyRate.toFixed(2) },
            reason: `Séjour raccourci : départ ramené du ${previousCheckOut.toISOString().slice(0, 10)} au ${checkOutDate.toISOString().slice(0, 10)}`,
          });
          await tx.auditLog.create({
            data: {
              actorId: scope.userId,
              action: 'RECEPTION_STAY_EXTEND',
              result: 'SUCCESS',
              targetId: id,
              details: {
                before: previousCheckOut.toISOString().slice(0, 10),
                after: checkOutDate.toISOString().slice(0, 10),
                shortened: true,
                total: result.total,
                takenFromCash: result.refunded,
              },
            },
          });
          return {
            id: before.id,
            reference: before.reference,
            status: before.status,
            checkOutDate: checkOutDate.toISOString().slice(0, 10),
            totalAmount: result.total,
          };
        }
        await lockAndCheckRoom(tx, before.roomId, previousCheckOut, checkOutDate, {
          excludeReservationId: id,
          ...(before.stay?.checkedInAt ? {
            plannedCheckInAt: before.stay.checkedInAt,
            plannedCheckOutAt,
          } : before.plannedCheckInAt ? {
            plannedCheckInAt: before.plannedCheckInAt,
            plannedCheckOutAt,
          } : {}),
        });
        const addedNights = countNights(previousCheckOut, checkOutDate);
        const extensionAmount = before.nightlyRate.mul(addedNights).toDecimalPlaces(2);
        const updated = await tx.reservation.update({
          where: { id },
          data: { checkOutDate, plannedCheckOutAt, totalAmount: before.totalAmount.add(extensionAmount) },
        });
        if (before.stay) {
          await tx.stay.update({ where: { id: before.stay.id }, data: { expectedCheckOutAt: plannedCheckOutAt } });
        }
        await tx.folioLine.create({
          data: {
            folioId: folio.id,
            type: 'ACCOMMODATION',
            description: `Prolongation · ${addedNights} nuit${addedNights > 1 ? 's' : ''}`,
            amount: extensionAmount,
            createdBy: scope.userId,
          },
        });
        if (folio.invoice) {
          await tx.invoice.update({ where: { id: folio.invoice.id }, data: { totalAmount: { increment: extensionAmount } } });
        }
        await notifyReceptionStaff(
          tx,
          [scope.userId, before.createdBy],
          `Séjour ${before.reference} prolongé de ${addedNights} nuit${addedNights > 1 ? 's' : ''} dans la chambre ${before.room.number} · ${extensionAmount.toFixed(2)} FCFA ajoutés au folio et à encaisser.`,
        );
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: 'RECEPTION_STAY_EXTEND',
            result: 'SUCCESS',
            targetId: id,
            details: {
              before: previousCheckOut.toISOString().slice(0, 10),
              after: checkOutDate.toISOString().slice(0, 10),
              addedNights,
              addedAmount: extensionAmount.toFixed(2),
            },
          },
        });
        return {
          id: updated.id,
          reference: updated.reference,
          status: updated.status,
          checkOutDate: updated.checkOutDate.toISOString().slice(0, 10),
          totalAmount: updated.totalAmount.toFixed(2),
        };
      }

      if (action === 'move') {
        if (before.status !== 'CHECKED_IN' || !before.roomId || !before.room || !before.stay) {
          throw new AppError(409, 'Seul un séjour en cours peut être changé de chambre.');
        }
        if (!changes.roomId || changes.roomId === before.roomId) {
          throw new AppError(400, 'Choisissez une autre chambre que la chambre actuelle.');
        }
        if (scope.roleCode === 'HOTEL_ADMIN' && !(await tx.room.findFirst({ where: { id: changes.roomId, assignedHotelAdminId: scope.userId }, select: { id: true } }))) {
          throw new AppError(404, 'Chambre de destination introuvable dans votre périmètre.');
        }
        const now = new Date();
        const remainingEnd = before.stay.expectedCheckOutAt ?? before.plannedCheckOutAt ?? before.checkOutDate;
        const today = parseDateOnly(hotelDateKey(now, configuration.timezone));
        const newRoom = await lockAndCheckRoom(tx, changes.roomId, today, before.checkOutDate, {
          excludeReservationId: id,
          plannedCheckInAt: now,
          plannedCheckOutAt: remainingEnd,
        });
        await tx.room.update({ where: { id: before.roomId }, data: { status: 'AVAILABLE', housekeepingStatus: 'CLEAN' } });
        await tx.room.update({ where: { id: newRoom.id }, data: { status: 'OCCUPIED' } });
        const updated = await tx.reservation.update({ where: { id }, data: { roomId: newRoom.id } });
        await tx.stay.update({ where: { id: before.stay.id }, data: { roomId: newRoom.id } });
        await notifyReceptionStaff(
          tx,
          [before.createdBy],
          `Chambre de la réservation ${before.reference} changée : ${before.room.number} → ${newRoom.number} par ${scope.name}.`,
          scope.userId,
        );
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: 'RECEPTION_ROOM_MOVE',
            result: 'SUCCESS',
            targetId: id,
            details: {
              before: { roomId: before.roomId, roomNumber: before.room.number },
              after: { roomId: newRoom.id, roomNumber: newRoom.number },
            },
          },
        });
        return {
          id: updated.id,
          reference: updated.reference,
          room: { id: newRoom.id, number: newRoom.number },
        };
      }

      // Séjour terminé : client, occupants, commerciale, commission et hébergement
      // (nuits/tarif) restent corrigeables. L'hébergement passe par la correction de
      // folio : la facture garde son numéro et prend le nouveau total.
      if (action === 'update' && before.status === 'CHECKED_OUT') {
        const blockedFields = ([
          ['stayType', changes.stayType],
          ['checkInDate', changes.checkInDate],
          ['checkInTime', changes.checkInTime],
          ['roomId', changes.roomId],
          ['includeBreakfast', changes.includeBreakfast],
          ['breakfastDays', changes.breakfastDays],
          ['breakfastName', changes.breakfastName],
          ['includeReceptionistBonus', changes.includeReceptionistBonus],
          ['receptionistBonusReason', changes.receptionistBonusReason],
        ] as const).filter(([, value]) => value !== undefined).map(([name]) => name);
        if (blockedFields.length) {
          throw new AppError(400, `Après le départ, ces champs ne sont plus modifiables : ${blockedFields.join(', ')}. Les montants se corrigent depuis le folio.`);
        }
        if (before.stayType !== 'OVERNIGHT' && (changes.checkOutDate || changes.agreedRate)) {
          throw new AppError(409, 'Une sieste terminée ne peut plus changer de dates ni de tarif.');
        }
        const newCheckOutDate = changes.checkOutDate ? parseDateOnly(changes.checkOutDate) : before.checkOutDate;
        const newNights = countNights(before.checkInDate, newCheckOutDate);
        if (newNights < 1 || newNights > 365) throw new AppError(400, 'La période doit durer de 1 à 365 nuits.');
        const newNightlyRate = convertedAgreedRate ?? before.nightlyRate;
        const stayChanged = newNights !== countNights(before.checkInDate, before.checkOutDate) || !newNightlyRate.equals(before.nightlyRate);
        if (stayChanged && !folio) throw new AppError(409, 'Ce séjour n’a pas de folio à corriger.');

        if (changes.clientId) {
          const client = await tx.client.findFirst({ where: { id: changes.clientId }, select: { id: true } });
          if (!client) throw new AppError(404, 'Client introuvable.');
        }
        const adults = changes.adults ?? before.adults;
        const children = changes.children ?? before.children;
        if (before.room?.category.capacity != null && adults + children > before.room.category.capacity) {
          throw new AppError(400, 'Le nombre d’occupants dépasse la capacité de la chambre.');
        }

        const salesAgentName = changes.salesAgentName === undefined ? before.salesAgentName : changes.salesAgentName || null;
        const salesAgentPhone = changes.salesAgentPhone === undefined ? before.salesAgentPhone : changes.salesAgentPhone || null;
        await syncReservationAgentAndCommission(tx, scope, { id, reference: before.reference, stayType: before.stayType }, { salesAgentName, salesAgentPhone }, changes);

        const newRateReason = changes.rateReason === undefined ? before.rateReason : changes.rateReason.trim() || null;
        const clientChanged = Boolean(changes.clientId) && changes.clientId !== before.clientId;
        const occupantsChanged = adults !== before.adults || children !== before.children;
        const agentChanged = salesAgentName !== before.salesAgentName || salesAgentPhone !== before.salesAgentPhone;
        const rateReasonChanged = newRateReason !== before.rateReason;
        if (!stayChanged && !clientChanged && !occupantsChanged && !agentChanged && !rateReasonChanged && !changes.includeCommission) {
          throw new AppError(400, 'Aucune modification à enregistrer.');
        }

        if (stayChanged && folio) {
          const correctionReason = (changes.rateReason ?? '').trim();
          await applyFolioCorrection(tx, scope, {
            folioId: folio.id,
            lines: [],
            stay: { nights: newNights, nightlyRate: newNightlyRate.toFixed(2) },
            reason: correctionReason.length >= 3 ? correctionReason : 'Correction après le départ',
          });
        }
        await tx.reservation.update({
          where: { id },
          data: {
            ...(clientChanged ? { clientId: changes.clientId } : {}),
            adults,
            children,
            salesAgentName,
            salesAgentPhone,
            rateReason: newRateReason,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: 'RECEPTION_RESERVATION_UPDATE',
            result: 'SUCCESS',
            targetId: id,
            details: {
              before: {
                clientId: before.clientId,
                checkOutDate: before.checkOutDate.toISOString().slice(0, 10),
                nightlyRate: before.nightlyRate.toFixed(2),
                adults: before.adults,
                children: before.children,
                salesAgentName: before.salesAgentName,
              },
              after: {
                clientId: changes.clientId ?? before.clientId,
                checkOutDate: newCheckOutDate.toISOString().slice(0, 10),
                nightlyRate: newNightlyRate.toFixed(2),
                adults,
                children,
                salesAgentName,
              },
              completedStay: true,
              invoiceNumber: folio?.invoice?.number ?? null,
            },
          },
        });
        const updated = await tx.reservation.findUniqueOrThrow({
          where: { id },
          include: { room: { include: { category: true } }, client: { select: { id: true, name: true } } },
        });
        return {
          id: updated.id,
          reference: updated.reference,
          status: updated.status,
          client: updated.client,
          room: updated.room
            ? { id: updated.room.id, number: updated.room.number, category: updated.room.category.name }
            : null,
          checkInDate: updated.checkInDate.toISOString().slice(0, 10),
          checkOutDate: updated.checkOutDate.toISOString().slice(0, 10),
          adults: updated.adults,
          children: updated.children,
          totalAmount: updated.totalAmount.toFixed(2),
        };
      }

      const inHouse = before.status === 'CHECKED_IN';
      if (!inHouse && !['PENDING', 'CONFIRMED'].includes(before.status)) throw new AppError(409, 'Une réservation terminée ou annulée ne peut plus être modifiée.');
      // Un client présent a souvent déjà payé : la modification reste permise tant que la facture n’est pas émise.
      if (folio?.invoice || (!inHouse && folio?.payments.length)) {
        throw new AppError(409, 'Une facture ou un paiement existe. Utilisez la procédure de correction autorisée.');
      }
      if (inHouse && !(changes.roomId ?? before.roomId)) throw new AppError(400, 'Un client présent doit garder une chambre.');

      const stayType = changes.stayType ?? before.stayType;
      if (stayType === 'OVERNIGHT' && !configuration.checkOutTime) {
        throw new AppError(409, 'L’heure conventionnelle de départ doit d’abord être configurée.');
      }
      const checkInDate = changes.checkInDate ? parseDateOnly(changes.checkInDate) : before.checkInDate;
      let checkOutDate = changes.checkOutDate ? parseDateOnly(changes.checkOutDate) : before.checkOutDate;
      let plannedCheckInAt: Date;
      let plannedCheckOutAt: Date;
      if (stayType === 'SIESTA') {
        const day = checkInDate.toISOString().slice(0, 10);
        if (changes.checkInTime) {
          plannedCheckInAt = parseHotelDateTime(`${day}T${changes.checkInTime}`, configuration.timezone);
          plannedCheckOutAt = siestaEndAt(plannedCheckInAt);
        } else if (before.stayType === 'SIESTA' && day === before.checkInDate.toISOString().slice(0, 10)) {
          plannedCheckInAt = before.plannedCheckInAt!;
          plannedCheckOutAt = before.plannedCheckOutAt!;
        } else {
          throw new AppError(400, 'L’heure d’arrivée est obligatoire pour une sieste.');
        }
        const endDay = hotelDateKey(plannedCheckOutAt, configuration.timezone);
        checkOutDate = parseDateOnly(endDay === day ? new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10) : endDay);
        const siestaToday = hotelDateKey(new Date(), configuration.timezone);
        const earliestSiestaDay = new Date(Date.parse(`${siestaToday}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
        if (day !== before.checkInDate.toISOString().slice(0, 10) && day < earliestSiestaDay) {
          throw new AppError(400, 'Une sieste ne peut être déplacée que dans la limite d’un jour de retard.');
        }
      } else {
        plannedCheckInAt = parseHotelDateTime(`${checkInDate.toISOString().slice(0, 10)}T${configuration.checkOutTime}`, configuration.timezone);
        plannedCheckOutAt = parseHotelDateTime(`${checkOutDate.toISOString().slice(0, 10)}T${configuration.checkOutTime}`, configuration.timezone);
      }
      const nights = countNights(checkInDate, checkOutDate);
      const checkInKey = checkInDate.toISOString().slice(0, 10);
      const beforeCheckInKey = before.checkInDate.toISOString().slice(0, 10);
      const todayKey = hotelDateKey(new Date(), configuration.timezone);
      // Même fenêtre qu'à la création : jusqu'à 7 jours dans le passé, et seulement
      // si la date d'arrivée est réellement déplacée (les anciens séjours restent modifiables).
      const earliestCheckIn = new Date(Date.parse(`${todayKey}T00:00:00.000Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
      const checkInMovedTooFar = checkInKey !== beforeCheckInKey && checkInKey < earliestCheckIn;
      if ((stayType === 'OVERNIGHT' && (!nights || nights > 365)) || checkInMovedTooFar) {
        throw new AppError(400, 'La période doit durer de 1 à 365 nuits et l’arrivée ne peut pas remonter à plus d’une semaine.');
      }
      if (plannedCheckOutAt <= plannedCheckInAt) throw new AppError(400, 'Les heures configurées produisent une période invalide.');
      if (inHouse && checkOutDate.getTime() !== before.checkOutDate.getTime() && checkOutDate.toISOString().slice(0, 10) < todayKey) {
        throw new AppError(400, 'La date de départ d’un client présent ne peut pas être passée.');
      }

      const roomId = changes.roomId ?? before.roomId;
      if (roomId && scope.roleCode === 'HOTEL_ADMIN' && !(await tx.room.findFirst({ where: { id: roomId, assignedHotelAdminId: scope.userId }, select: { id: true } }))) {
        throw new AppError(404, 'Chambre introuvable dans votre périmètre.');
      }
      const room = roomId ? await lockAndCheckRoom(tx, roomId, checkInDate, checkOutDate, {
        excludeReservationId: id,
        plannedCheckInAt,
        plannedCheckOutAt,
      }) : null;
      const adults = changes.adults ?? before.adults;
      const children = changes.children ?? before.children;
      if (room && room.category.capacity !== null && adults + children > room.category.capacity) {
        throw new AppError(400, 'Le nombre d\u2019occupants dépasse la capacité de la chambre.');
      }
      if (!room && (changes.agreedRate || changes.includeBreakfast || changes.includeCommission)) {
        throw new AppError(400, 'Attribuez une chambre pour saisir un tarif, un petit-déjeuner ou une commission.');
      }

      if (changes.clientId) {
        const client = await tx.client.findFirst({ where: { id: changes.clientId }, select: { id: true } });
        if (!client) throw new AppError(404, 'Client introuvable.');
      }

      const nightlyRate = !room
        ? new Prisma.Decimal(0)
        : convertedAgreedRate
          ? convertedAgreedRate
          : roomId === before.roomId && stayType === before.stayType
            ? before.nightlyRate
            : stayType === 'SIESTA'
              ? room.siestaRateMin ?? room.category.siestaRate ?? new Prisma.Decimal(0)
              : room.nightlyRateMin ?? room.category.nightlyRate;
      if (room && !nightlyRate.gt(0)) throw new AppError(400, 'Le tarif convenu doit être supérieur à zéro.');
      const rateChanged = roomId !== before.roomId || stayType !== before.stayType || !nightlyRate.equals(before.nightlyRate);
      if (room && stayType === 'SIESTA' && rateChanged) {
        const minimum = room.siestaRateMin ?? room.category.siestaRate;
        const maximum = room.siestaRateMax ?? minimum;
        if (!minimum) throw new AppError(409, 'Aucun tarif de sieste n’est configuré pour cette chambre.');
        if (nightlyRate.lt(minimum) || (maximum && nightlyRate.gt(maximum))) {
          throw new AppError(400, 'Le tarif de sieste est hors de la fourchette autorisée pour cette chambre.');
        }
      }
      const ratePolicy = room ? nightlyRatePolicy(
        (room.nightlyRateMin ?? room.category.nightlyRate).toFixed(2),
        (room.nightlyRateMax ?? room.category.nightlyRate).toFixed(2),
      ) : null;
      const rateReason = changes.rateReason === undefined ? before.rateReason : changes.rateReason || null;
      if (stayType === 'OVERNIGHT' && ratePolicy && !rateReason
        && isRateOutsideRange(nightlyRate.toFixed(2), ratePolicy.minimum, ratePolicy.maximum)) {
        throw new AppError(400, 'Une justification est obligatoire pour un tarif hors de la fourchette autorisée.');
      }
      const computedTotal = !room
        ? new Prisma.Decimal(0)
        : stayType === 'SIESTA'
          ? nightlyRate
          : nightlyRate.mul(nights).toDecimalPlaces(2);
      // Client présent : on n’applique que la différence, pour garder les suppléments déjà facturés.
      const previousBase = before.stayType === 'SIESTA' ? before.nightlyRate : before.nightlyRate.mul(countNights(before.checkInDate, before.checkOutDate)).toDecimalPlaces(2);
      const stayDifference = computedTotal.sub(previousBase);
      const totalAmount = inHouse ? before.totalAmount.add(stayDifference) : computedTotal;
      if (totalAmount.lt(0)) throw new AppError(400, 'Cette modification rendrait le total du séjour négatif.');
      if (totalAmount.gt('99999999.99')) {
        throw new AppError(400, 'Le total du séjour dépasse la limite comptable autorisée en XAF.');
      }

      // Bonus logement : mêmes règles qu'à la création.
      let bonus: { receptionistBonusEligible: boolean; receptionistBonusReason: string | null } | null = null;
      if (changes.includeReceptionistBonus !== undefined) {
        const entitlement = room && stayType === 'OVERNIGHT' && ratePolicy
          ? receptionistBonusEntitlement(nightlyRate, ratePolicy.maximum)
          : new Prisma.Decimal(0);
        const reason = changes.receptionistBonusReason?.trim() || null;
        if (entitlement.gt(0) && !changes.includeReceptionistBonus && !reason) {
          throw new AppError(400, 'Indiquez le motif de la dérogation si le bonus réceptionniste n’est pas versé.');
        }
        bonus = {
          receptionistBonusEligible: entitlement.isZero() || changes.includeReceptionistBonus,
          receptionistBonusReason: entitlement.gt(0) && !changes.includeReceptionistBonus ? reason : null,
        };
      }

      // Commerciale et commission apporteur : mêmes règles qu'à la création.
      const salesAgentName = changes.salesAgentName ?? before.salesAgentName;
      const salesAgentPhone = changes.salesAgentPhone ?? before.salesAgentPhone;
      await syncReservationAgentAndCommission(tx, scope, { id, reference: before.reference, stayType }, { salesAgentName, salesAgentPhone }, changes);

      // Petit-déjeuner : la ligne existante est lue avant que le journal ne soit réécrit.
      const breakfast = folio ? await findBreakfastLine(tx, id, folio.id) : null;
      let breakfastAmount = breakfast?.amount ?? new Prisma.Decimal(0);
      if (breakfast && (!room || stayType !== 'OVERNIGHT' || changes.includeBreakfast === false)) {
        await tx.folioLine.delete({ where: { id: breakfast.id } });
        breakfastAmount = new Prisma.Decimal(0);
      } else if (folio && room && stayType === 'OVERNIGHT' && changes.includeBreakfast) {
        const days = changes.breakfastDays ?? nights!;
        if (days > nights!) throw new AppError(400, 'Le nombre de jours de petit-déjeuner ne peut pas dépasser le nombre de nuits du séjour.');
        const description = changes.breakfastName ?? breakfast?.description ?? 'Petit-déjeuner';
        const sameDays = breakfast && days === await breakfastDaysFor(tx, breakfast.amount, before.checkInDate, before.checkOutDate);
        breakfastAmount = sameDays ? breakfast.amount : new Prisma.Decimal(await breakfastUnitPrice(tx)).mul(days);
        if (breakfast) {
          await tx.folioLine.update({ where: { id: breakfast.id }, data: { description, amount: breakfastAmount } });
        } else {
          await tx.folioLine.create({ data: { folioId: folio.id, type: 'SERVICE', description, amount: breakfastAmount, createdBy: scope.userId } });
        }
        if (!sameDays) {
          const restaurantUsers = await tx.user.findMany({ where: { active: true, role: { code: { in: ['BAR_SERVER'] } } }, select: { id: true } });
          if (restaurantUsers.length) {
            await tx.notification.createMany({
              data: restaurantUsers.map((user) => ({ userId: user.id, message: `${description} × ${days} jour${days > 1 ? 's' : ''} pour la chambre ${room.number} (réservation ${before.reference} modifiée).` })),
            });
          }
        }
      }

      const updated = await tx.reservation.update({
        where: { id },
        data: {
          roomId,
          clientId: changes.clientId,
          stayType,
          checkInDate,
          checkOutDate,
          plannedCheckInAt,
          plannedCheckOutAt,
          adults,
          children,
          nightlyRate,
          ...(changes.agreedRate
            ? { inputNightlyRate: new Prisma.Decimal(changes.agreedRate), inputCurrency: configuration.currency }
            : rateChanged
              ? { inputNightlyRate: nightlyRate, inputCurrency: 'XAF' }
              : {}),
          rateReason,
          ...(bonus ?? {}),
          salesAgentName: salesAgentName || null,
          salesAgentPhone: salesAgentPhone || null,
          totalAmount,
        },
        include: {
          room: { include: { category: true } },
          client: { select: { id: true, name: true } },
        },
      });
      if (folio) {
        const accommodationLine = await tx.folioLine.findFirst({
          where: { folioId: folio.id, type: 'ACCOMMODATION' },
          select: { id: true },
        });
        const lineData = {
          description: stayType === 'SIESTA'
            ? 'Sieste · 3 h 30'
            : `Hébergement · ${nights} nuit${nights! > 1 ? 's' : ''}`,
          amount: totalAmount,
        };
        if (inHouse && accommodationLine) {
          if (!stayDifference.isZero()) {
            await tx.folioLine.create({ data: { folioId: folio.id, type: 'ACCOMMODATION', description: 'Modification du séjour', amount: stayDifference, createdBy: scope.userId } });
          }
        } else if (!room) {
          if (accommodationLine) await tx.folioLine.delete({ where: { id: accommodationLine.id } });
        } else if (accommodationLine) {
          await tx.folioLine.update({ where: { id: accommodationLine.id }, data: lineData });
        } else {
          await tx.folioLine.create({
            data: { folioId: folio.id, type: 'ACCOMMODATION', ...lineData, createdBy: scope.userId },
          });
        }
      }
      if (inHouse) {
        if (folio) {
          const lines = await tx.folioLine.findMany({ where: { folioId: folio.id }, select: { amount: true } });
          const billed = lines.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0));
          const paid = folio.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
          if (billed.lt(paid)) throw new AppError(409, `Le nouveau total (${billed.toFixed(0)} XAF) est inférieur à ce qui est déjà encaissé (${paid.toFixed(0)} XAF).`);
        }
        if (before.roomId && roomId && roomId !== before.roomId) {
          await tx.room.update({ where: { id: before.roomId }, data: { status: 'AVAILABLE', housekeepingStatus: 'CLEAN' } });
          await tx.room.update({ where: { id: roomId }, data: { status: 'OCCUPIED' } });
        }
        if (before.stay) {
          const stayMoved = checkOutDate.getTime() !== before.checkOutDate.getTime() || stayType !== before.stayType;
          await tx.stay.update({
            where: { id: before.stay.id },
            data: {
              roomId: roomId!,
              ...(stayMoved ? { expectedCheckOutAt: stayType === 'SIESTA' && before.stay.checkedInAt ? siestaEndAt(before.stay.checkedInAt) : plannedCheckOutAt } : {}),
            },
          });
        }
      }
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_RESERVATION_UPDATE',
          result: 'SUCCESS',
          targetId: id,
          details: {
            before: {
              roomId: before.roomId,
              checkInDate: before.checkInDate.toISOString().slice(0, 10),
              checkOutDate: before.checkOutDate.toISOString().slice(0, 10),
              totalAmount: before.totalAmount.toFixed(2),
              nightlyRate: before.nightlyRate.toFixed(2),
            },
            after: {
              roomId: updated.roomId,
              checkInDate: updated.checkInDate.toISOString().slice(0, 10),
              checkOutDate: updated.checkOutDate.toISOString().slice(0, 10),
              totalAmount: updated.totalAmount.toFixed(2),
              nightlyRate: updated.nightlyRate.toFixed(2),
            },
            breakfastAmount: breakfastAmount.toFixed(2),
          },
        },
      });
      return {
        id: updated.id,
        reference: updated.reference,
        status: updated.status,
        client: updated.client,
        room: updated.room
          ? { id: updated.room.id, number: updated.room.number, category: updated.room.category.name }
          : null,
        checkInDate: updated.checkInDate.toISOString().slice(0, 10),
        checkOutDate: updated.checkOutDate.toISOString().slice(0, 10),
        adults: updated.adults,
        children: updated.children,
        totalAmount: updated.totalAmount.toFixed(2),
      };
    });

    return NextResponse.json({ reservation });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Une réservation identique existe déjà.' }, { status: 409 });
    }
    throw error;
  }
}
