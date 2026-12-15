import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { folioTotals, hotelDateKey, lockAndCheckRoom, notifyReceptionStaff } from '@/server/reception';
import { canCheckout } from '@/features/reception/domain';
import { issueStayInvoice } from '@/server/stay-checkout';
import { siestaEndAt } from '@/features/reception/domain';
import { convertToXaf } from '@/server/currency';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const actionSchema = z.object({
  action: z.enum(['confirm', 'cancel', 'check-in', 'check-out', 'reactivate']),
  actualCheckInAt: z.string().datetime({ offset: true }).optional(),
  correctionReason: z.string().trim().min(8).max(500).optional(),
  presenceVerified: z.literal(true).optional(),
  lateCheckout: z.discriminatedUnion('decision', [
    z.object({ decision: z.literal('next_night') }),
    z.object({
      decision: z.literal('fine_agreement'),
      amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
      reason: z.string().trim().min(8).max(500),
    }),
  ]).optional(),
}).superRefine((value, context) => {
  if (value.action !== 'check-in' && (value.actualCheckInAt || value.correctionReason)) {
    context.addIssue({ code: 'custom', message: 'Une correction d’arrivée ne s’applique qu’au check-in.' });
  }
  if (value.action !== 'check-out' && value.lateCheckout) {
    context.addIssue({ code: 'custom', path: ['lateCheckout'], message: 'Une décision de départ tardif ne s’applique qu’au check-out.' });
  }
  if (value.actualCheckInAt && !value.correctionReason) {
    context.addIssue({ code: 'custom', path: ['correctionReason'], message: 'Justification obligatoire pour corriger l’heure réelle.' });
  }
  if (!value.actualCheckInAt && value.correctionReason) {
    context.addIssue({ code: 'custom', path: ['actualCheckInAt'], message: 'L’heure corrigée est obligatoire avec sa justification.' });
  }
});

const requiredPermission = {
  confirm: 'reservations.confirm',
  cancel: 'reservations.cancel',
  'check-in': 'stays.checkin',
  'check-out': 'stays.checkout',
  reactivate: 'stays.checkout',
} as const;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Action de réservation invalide.' }, { status: 400 });
    const { action, actualCheckInAt: correctedArrival, correctionReason, lateCheckout, presenceVerified } = parsed.data;
    const scope = await authorizedScope(requiredPermission[action]);
    if (correctedArrival) await authorizedScope('stays.checkin.correct');
    const configuration = await hotelConfiguration();
    const lateAgreementAmount = lateCheckout?.decision === 'fine_agreement'
      ? await convertToXaf(lateCheckout.amount, configuration.currency)
      : null;
    const { id } = await params;
    const result = await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Reservation WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Réservation introuvable.');

      const reservation = await tx.reservation.findFirst({
        where: { id },
        include: {
          room: true,
          folio: { include: { lines: { select: { amount: true } }, payments: { select: { amount: true } }, invoice: true } },
          stay: true,
        },
      });
      if (!reservation) throw new AppError(404, 'Réservation introuvable dans cet établissement.');
      if (scope.roleCode === 'HOTEL_ADMIN' && (!reservation.roomId || !(await tx.room.findFirst({ where: { id: reservation.roomId, assignedHotelAdminId: scope.userId }, select: { id: true } })))) {
        throw new AppError(404, 'Réservation introuvable dans votre périmètre de chambres.');
      }
      const before = reservation.status;
      let folio = reservation.folio;
      if ((action === 'cancel' || action === 'check-out') && folio) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM Folio WHERE id = ${folio.id} ${forUpdateClause()}
        `;
        folio = await tx.folio.findFirst({
          where: { id: folio.id },
          include: { lines: { select: { amount: true } }, payments: { select: { amount: true } }, invoice: true },
        });
      }

      if (action === 'confirm') {
        if (reservation.status !== 'PENDING') throw new AppError(409, 'Seule une réservation en attente peut être confirmée.');
        const updated = await tx.reservation.update({ where: { id }, data: { status: 'CONFIRMED' } });
        await tx.auditLog.create({
          data: { actorId: scope.userId, action: 'RECEPTION_RESERVATION_CONFIRM', result: 'SUCCESS', targetId: id, details: { before, after: updated.status } },
        });
        return { status: updated.status };
      }

      if (action === 'cancel') {
        if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) throw new AppError(409, 'Cette réservation ne peut plus être annulée depuis la réception.');
        if (folio?.invoice) throw new AppError(409, 'Une facture a été émise. Utilisez la procédure de correction autorisée.');
        if (folio && folioTotals(folio).paid.gt(0)) {
          throw new AppError(409, 'Un paiement existe. Un remboursement autorisé est requis avant l\u2019annulation.');
        }
        const updated = await tx.reservation.update({ where: { id }, data: { status: 'CANCELLED' } });
        if (folio) {
          await tx.folioLine.deleteMany({ where: { folioId: folio.id } });
          await tx.folio.update({
            where: { id: folio.id },
            data: { status: 'CLOSED', closedAt: new Date() },
          });
        }
        await notifyReceptionStaff(
          tx,
          [reservation.createdBy],
          `Réservation ${reservation.reference} annulée par ${scope.name}.`,
          scope.userId,
        );
        await tx.auditLog.create({
          data: { actorId: scope.userId, action: 'RECEPTION_RESERVATION_CANCEL', result: 'SUCCESS', targetId: id, details: { before, after: updated.status } },
        });
        return { status: updated.status };
      }

      if (action === 'check-in') {
        if (reservation.status !== 'CONFIRMED') throw new AppError(409, 'Confirmez la réservation avant le check-in.');
        if (!reservation.roomId) {
          throw new AppError(409, 'Attribuez une chambre avant le check-in.');
        }
        const today = hotelDateKey(new Date(), configuration.timezone);
        const checkInDate = reservation.checkInDate.toISOString().slice(0, 10);
        const earliestCheckIn = new Date(Date.parse(`${today}T00:00:00.000Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
        // Une sieste peut être enregistrée le jour même ou avec un jour de retard.
        const earliestSiestaCheckIn = new Date(Date.parse(`${today}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
        if (reservation.stayType === 'SIESTA'
          ? checkInDate > today || checkInDate < earliestSiestaCheckIn
          : checkInDate > today || checkInDate < earliestCheckIn) {
          throw new AppError(409, reservation.stayType === 'SIESTA'
            ? 'Le check-in d’une sieste est autorisé le jour même ou le lendemain.'
            : 'Le check-in est autorisé à la date prévue ou jusqu’à 7 jours après l’arrivée.');
        }

        const recordedAt = new Date();
        // Arrivée enregistrée avec du retard (date dans les 7 derniers jours) :
        // l'heure réelle déclarée est l'heure d'arrivée planifiée, dans le passé.
        const backdated = checkInDate < today;
        const actualCheckInAt = correctedArrival
          ? new Date(correctedArrival)
          : backdated && reservation.plannedCheckInAt
            ? reservation.plannedCheckInAt
            : recordedAt;
        const actualDate = hotelDateKey(actualCheckInAt, configuration.timezone);
        if (actualCheckInAt > recordedAt || actualDate !== checkInDate) {
          throw new AppError(400, 'L’heure réelle d’arrivée doit être passée et correspondre à la date prévue.');
        }
        const expectedCheckOutAt = reservation.stayType === 'SIESTA'
          ? siestaEndAt(actualCheckInAt)
          : reservation.plannedCheckOutAt;

        const room = await lockAndCheckRoom(
          tx,
          reservation.roomId,
          reservation.checkInDate,
          reservation.checkOutDate,
          {
            excludeReservationId: reservation.id,
            ...(expectedCheckOutAt ? {
              plannedCheckInAt: actualCheckInAt,
              plannedCheckOutAt: expectedCheckOutAt,
            } : {}),
          },
        );
        if (room.status !== 'AVAILABLE') throw new AppError(409, 'La chambre doit être disponible et prête pour le check-in.');
        await tx.room.update({ where: { id: room.id }, data: { status: 'OCCUPIED' } });
        await tx.stay.create({
          data: {
            reservationId: reservation.id,
            roomId: room.id,
            checkedInAt: actualCheckInAt,
            checkInRecordedAt: recordedAt,
            expectedCheckOutAt,
            checkedInBy: scope.userId,
          },
        });
        const updated = await tx.reservation.update({
          where: { id },
          data: { status: 'CHECKED_IN', checkedInAt: actualCheckInAt },
        });
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: correctedArrival ? 'RECEPTION_STAY_CHECK_IN_CORRECTED' : 'RECEPTION_STAY_CHECK_IN',
            result: 'SUCCESS',
            targetId: id,
            details: {
              before,
              after: updated.status,
              roomId: room.id,
              actualCheckInAt: actualCheckInAt.toISOString(),
              recordedAt: recordedAt.toISOString(),
              expectedCheckOutAt: expectedCheckOutAt?.toISOString() ?? null,
              correctionReason: correctionReason ?? null,
            },
          },
        });
        return {
          status: updated.status,
          checkedInAt: updated.checkedInAt,
          checkInRecordedAt: recordedAt,
          expectedCheckOutAt,
        };
      }

      if (action === 'reactivate') {
        if (reservation.status !== 'CHECKED_OUT' || !reservation.stay || !folio) {
          throw new AppError(409, 'Seul un séjour clôturé peut être réactivé.');
        }
        if (!reservation.roomId) throw new AppError(409, 'La chambre du séjour est introuvable.');
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM Room WHERE id = ${reservation.roomId} ${forUpdateClause()}
        `;
        const room = await tx.room.findUnique({ where: { id: reservation.roomId }, select: { id: true, status: true, technicalStatus: true } });
        if (!room) throw new AppError(404, 'Chambre introuvable.');
        if (room.technicalStatus === 'OUT_OF_SERVICE') throw new AppError(409, 'La chambre est hors service : réactivation impossible.');
        const conflictingStay = await tx.stay.findFirst({
          where: { roomId: room.id, checkedOutAt: null, NOT: { reservationId: reservation.id } },
          select: { id: true },
        });
        if (conflictingStay) throw new AppError(409, 'La chambre a été réoccupée : réactivation impossible.');
        await tx.stay.update({
          where: { id: reservation.stay.id },
          data: { checkedOutAt: null, checkOutRecordedAt: null, checkedOutBy: null },
        });
        await tx.reservation.update({ where: { id }, data: { status: 'CHECKED_IN', checkedOutAt: null } });
        await tx.room.update({ where: { id: room.id }, data: { status: 'OCCUPIED' } });
        if (folio.status === 'CLOSED') {
          await tx.folio.update({ where: { id: folio.id }, data: { status: 'OPEN', closedAt: null } });
        }
        await tx.auditLog.create({
          data: {
            actorId: scope.userId,
            action: 'RECEPTION_STAY_REACTIVATE',
            result: 'SUCCESS',
            targetId: id,
            details: { before: 'CHECKED_OUT', after: 'CHECKED_IN', roomId: room.id },
          },
        });
        return { status: 'CHECKED_IN' };
      }

      if (reservation.status !== 'CHECKED_IN' || !reservation.roomId || !reservation.stay || !folio) {
        throw new AppError(409, 'Ce séjour ne peut pas être clôturé.');
      }
      if (reservation.stayType === 'SIESTA' && !presenceVerified) {
        throw new AppError(400, 'Vérifiez la chambre et confirmez le départ du client avant le check-out.');
      }
      const now = new Date();
      const expectedCheckOutAt = reservation.stay.expectedCheckOutAt ?? reservation.plannedCheckOutAt;
      const isLateOvernightCheckOut = reservation.stayType === 'OVERNIGHT'
        && Boolean(expectedCheckOutAt && now > expectedCheckOutAt);
      if (lateCheckout && !isLateOvernightCheckOut) {
        throw new AppError(409, 'Le délai de départ prévu n’est pas encore dépassé.');
      }

      let lateCheckoutRecorded = false;
      if (isLateOvernightCheckOut) {
        const existingDecision = await tx.auditLog.findFirst({
          where: { action: 'RECEPTION_STAY_LATE_CHECKOUT', result: 'SUCCESS', targetId: id },
          select: { id: true },
        });
        lateCheckoutRecorded = Boolean(existingDecision);
        if (!existingDecision) {
          if (!lateCheckout) throw new AppError(409, 'Choisissez une option pour le départ tardif.');
          const lateFee = lateCheckout.decision === 'next_night'
            ? reservation.nightlyRate
            : lateAgreementAmount ?? new Prisma.Decimal(0);
          const totalsBeforeLateFee = folioTotals(folio);
          if (totalsBeforeLateFee.billed.add(lateFee).gt('99999999.99')) {
            throw new AppError(400, 'Le total du folio dépasse la limite autorisée.');
          }
          const description = lateCheckout.decision === 'next_night'
            ? 'Départ tardif · nuitée supplémentaire'
            : 'Départ tardif · amende / entente';
          if (lateFee.gt(0)) {
            await tx.folioLine.create({
              data: {
                folioId: folio.id,
                type: 'ACCOMMODATION',
                description,
                amount: lateFee,
                createdBy: scope.userId,
              },
            });
            if (folio.invoice) {
              await tx.invoice.update({
                where: { id: folio.invoice.id },
                data: { totalAmount: { increment: lateFee } },
              });
            }
          }
          await tx.auditLog.create({
            data: {
              actorId: scope.userId,
              action: 'RECEPTION_STAY_LATE_CHECKOUT',
              result: 'SUCCESS',
              targetId: id,
              details: {
                decision: lateCheckout.decision,
                amount: lateFee.toFixed(2),
                reason: lateCheckout.decision === 'fine_agreement' ? lateCheckout.reason : null,
                expectedCheckOutAt: expectedCheckOutAt?.toISOString() ?? null,
                recordedAt: now.toISOString(),
              },
            },
          });
          lateCheckoutRecorded = true;
          const balanceAfterLateFee = Prisma.Decimal.max(
            totalsBeforeLateFee.billed.add(lateFee).sub(totalsBeforeLateFee.paid),
            0,
          );
          if (!folio.invoice || balanceAfterLateFee.gt(0)) {
            return {
              status: before,
              requiresPayment: true,
              requiresInvoice: !folio.invoice,
              balance: balanceAfterLateFee.toFixed(2),
            };
          }
        }
      }

      // Sieste : la facture est émise au départ, sans passage obligatoire par le folio.
      if (!folio.invoice && reservation.stayType === 'SIESTA' && folioTotals(folio).billed.gt(0)) {
        const client = await tx.client.findUniqueOrThrow({ where: { id: reservation.clientId }, select: { name: true } });
        const invoice = await issueStayInvoice(tx, {
          folioId: folio.id,
          total: folioTotals(folio).billed,
          payerName: client.name,
          cashierName: scope.name,
          actorId: scope.userId,
        });
        folio = { ...folio, invoice };
      }

      if (!folio.invoice) {
        if (lateCheckoutRecorded) {
          return { status: before, requiresPayment: true, requiresInvoice: true, balance: folioTotals(folio).balance.toFixed(2) };
        }
        throw new AppError(409, 'Émettez la facture avant le check-out.');
      }
      const totals = folioTotals(folio);
      if (lateCheckoutRecorded && totals.balance.gt(0)) {
        return {
          status: before,
          requiresPayment: true,
          requiresInvoice: false,
          balance: totals.balance.toFixed(2),
        };
      }
      if (!canCheckout(totals.balance.mul(100).toNumber(), configuration.allowCheckoutWithBalance)) {
        throw new AppError(409, `Le solde de ${totals.balance.toFixed(2)} reste à encaisser avant le check-out.`);
      }

      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Room WHERE id = ${reservation.roomId} ${forUpdateClause()}
      `;
      await tx.stay.update({
        where: { id: reservation.stay.id },
        data: { checkedOutAt: now, checkOutRecordedAt: now, checkedOutBy: scope.userId },
      });
      await tx.reservation.update({ where: { id }, data: { status: 'CHECKED_OUT', checkedOutAt: now } });
      await tx.room.update({
        where: { id: reservation.roomId },
        data: { status: 'AVAILABLE', housekeepingStatus: 'CLEAN' },
      });
      await tx.folio.update({ where: { id: folio.id }, data: { status: 'CLOSED', closedAt: now } });
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_STAY_CHECK_OUT',
          result: 'SUCCESS',
          targetId: id,
          details: { before, after: 'CHECKED_OUT', balance: totals.balance.toFixed(2), presenceVerified: Boolean(presenceVerified) },
        },
      });
      return { status: 'CHECKED_OUT' };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
