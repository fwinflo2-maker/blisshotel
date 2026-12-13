import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { countNights, folioTotals, lockAndCheckRoom, notifyReceptionStaff, parseDateOnly, parseHotelDateTime } from '@/server/reception';
import { hotelConfiguration } from '@/server/hotel';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

const schema = z.object({
  lines: z.array(z.object({
    id: z.string().min(1),
    amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  })).max(100),
  stay: z.object({
    nights: z.number().int().min(1).max(365),
    nightlyRate: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  }).optional(),
  reason: z.string().trim().min(3).max(300),
});

const zero = () => new Prisma.Decimal(0);

/**
 * Corrige des montants saisis par erreur, y compris après l'arrivée et la facturation.
 * La facture garde son numéro et prend le nouveau total. Si l'encaissé dépasse ce total,
 * la différence sort de la caisse ouverte de la personne qui corrige : un règlement de
 * cette session est diminué, sinon une sortie négative y est inscrite (les caisses déjà
 * clôturées ne sont jamais réécrites).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const scope = await authorizedScope('invoices.create');
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Indiquez un montant valide et le motif de la correction.' }, { status: 400 });
    const { lines, stay, reason } = parsed.data;
    const { id } = await params;
    const configuration = await hotelConfiguration();

    const result = await db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM Folio WHERE id = ${id} ${forUpdateClause()}
      `;
      if (!locked.length) throw new AppError(404, 'Folio introuvable.');
      const folio = await tx.folio.findFirst({
        where: { id },
        include: { lines: { orderBy: { createdAt: 'asc' } }, payments: { orderBy: { createdAt: 'desc' } }, invoice: true, reservation: { include: { stay: true } } },
      });
      if (!folio) throw new AppError(404, 'Folio introuvable.');
      const reservation = folio.reservation;
      if (reservation.status === 'CANCELLED') throw new AppError(409, 'Une réservation annulée ne peut pas être corrigée.');

      const changes: { id: string; description: string; before: string; after: string }[] = [];
      const amounts = new Map(folio.lines.map((line) => [line.id, line.amount]));
      for (const change of lines) {
        const line = folio.lines.find((item) => item.id === change.id);
        if (!line) throw new AppError(404, 'Ligne introuvable sur ce folio.');
        const amount = new Prisma.Decimal(change.amount);
        if (amount.equals(line.amount)) continue;
        if (line.restaurantOrderId) throw new AppError(409, 'Une ligne du bar-restaurant se corrige depuis la commande.');
        amounts.set(line.id, amount);
        changes.push({ id: line.id, description: line.description, before: line.amount.toFixed(2), after: amount.toFixed(2) });
      }

      // Nuitées : le nombre de nuits et le tarif remplacent les lignes d'hébergement (séjour et prolongations).
      let stayChange: { nights: number; nightlyRate: Prisma.Decimal; checkOutDate: Date } | null = null;
      if (stay) {
        if (reservation.stayType !== 'OVERNIGHT') throw new AppError(409, 'Une sieste n’a pas de nombre de nuits.');
        const nightlyRate = new Prisma.Decimal(stay.nightlyRate);
        const total = nightlyRate.mul(stay.nights).toDecimalPlaces(2);
        if (!nightlyRate.gt(0)) throw new AppError(400, 'Le tarif par nuit doit être supérieur à zéro.');
        const checkOutDate = new Date(reservation.checkInDate.getTime() + stay.nights * 86_400_000);
        const [first, ...others] = folio.lines.filter((line) => line.type === 'ACCOMMODATION');
        if (!first) throw new AppError(409, 'Ce folio n’a pas de ligne d’hébergement.');
        const datesChanged = checkOutDate.getTime() !== reservation.checkOutDate.getTime();
        const before = [first, ...others].reduce((sum, line) => sum.add(line.amount), zero());
        if (datesChanged || !before.equals(total)) {
          const description = `Hébergement · ${stay.nights} nuit${stay.nights > 1 ? 's' : ''}`;
          await tx.folioLine.update({ where: { id: first.id }, data: { description, amount: total } });
          if (others.length) await tx.folioLine.deleteMany({ where: { id: { in: others.map((line) => line.id) } } });
          for (const line of others) amounts.delete(line.id);
          amounts.set(first.id, total);
          changes.push({ id: first.id, description, before: before.toFixed(2), after: total.toFixed(2) });
          stayChange = { nights: stay.nights, nightlyRate, checkOutDate };
        }
        if (datesChanged) {
          if (!configuration.checkOutTime) throw new AppError(409, 'L’heure conventionnelle de départ doit être configurée.');
          const key = parseDateOnly(checkOutDate.toISOString().slice(0, 10)).toISOString().slice(0, 10);
          const plannedCheckOutAt = parseHotelDateTime(`${key}T${configuration.checkOutTime}`, configuration.timezone);
          const gone = reservation.status === 'CHECKED_OUT';
          if (!gone && reservation.roomId && checkOutDate > reservation.checkOutDate) {
            await lockAndCheckRoom(tx, reservation.roomId, reservation.checkOutDate, checkOutDate, { excludeReservationId: reservation.id });
          }
          await tx.reservation.update({ where: { id: reservation.id }, data: { checkOutDate, plannedCheckOutAt } });
          if (!gone && reservation.stay) await tx.stay.update({ where: { id: reservation.stay.id }, data: { expectedCheckOutAt: plannedCheckOutAt } });
        }
      }
      if (!changes.length) throw new AppError(400, 'Rien n’a été modifié.');

      const billed = [...amounts.values()].reduce((sum, amount) => sum.add(amount), zero());
      if (!billed.gt(0) || billed.gt('99999999.99')) throw new AppError(400, 'Le total du folio doit être supérieur à zéro.');
      for (const change of changes) {
        await tx.folioLine.update({ where: { id: change.id }, data: { amount: amounts.get(change.id)! } });
      }

      // Le tarif de la réservation suit l'hébergement : prolongations et bonus s'en servent.
      if (stayChange || folio.lines.some((line) => line.type === 'ACCOMMODATION' && changes.some((change) => change.id === line.id))) {
        const accommodation = folio.lines
          .filter((line) => line.type === 'ACCOMMODATION' && amounts.has(line.id))
          .reduce((sum, line) => sum.add(amounts.get(line.id)!), zero());
        const nights = reservation.stayType === 'SIESTA' ? 1 : stayChange?.nights ?? (countNights(reservation.checkInDate, reservation.checkOutDate) || 1);
        const nightlyRate = stayChange?.nightlyRate ?? accommodation.div(nights).toDecimalPlaces(2);
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { totalAmount: accommodation, nightlyRate, inputNightlyRate: nightlyRate, inputCurrency: 'XAF', rateReason: reason },
        });
      }

      let excess = folioTotals(folio).paid.sub(billed);
      const refunded = excess.gt(0) ? excess : zero();
      if (excess.gt(0)) {
        const open = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM CashSession
          WHERE userId = ${scope.userId}
            AND status = 'OPEN'
          ${forUpdateClause()}
        `;
        if (!open.length) throw new AppError(409, 'Ouvrez votre caisse : le trop-perçu doit en sortir.');
        const sessionId = open[0].id;

        const byMethod = new Map<string, Prisma.Decimal>();
        for (const payment of folio.payments) {
          byMethod.set(payment.paymentMethodId, (byMethod.get(payment.paymentMethodId) ?? zero()).add(payment.amount));
        }
        for (const [paymentMethodId, net] of byMethod) {
          if (!excess.gt(0)) break;
          if (!net.gt(0)) continue;
          let share = Prisma.Decimal.min(net, excess);
          excess = excess.sub(share);
          for (const payment of folio.payments) {
            if (!share.gt(0)) break;
            if (payment.cashSessionId !== sessionId || payment.paymentMethodId !== paymentMethodId
              || payment.restaurantOrderId || !payment.amount.gt(0)) continue;
            const part = Prisma.Decimal.min(payment.amount, share);
            await tx.payment.update({ where: { id: payment.id }, data: { amount: payment.amount.sub(part), inputAmount: null, inputCurrency: null } });
            share = share.sub(part);
          }
          if (share.gt(0)) {
            await tx.payment.create({
              data: {
                folioId: folio.id,
                cashSessionId: sessionId,
                paymentMethodId,
                receivedBy: scope.userId,
                idempotencyKey: `CORR-${folio.id}-${paymentMethodId}-${Date.now()}`.slice(0, 100),
                amount: share.neg(),
                description: `Correction ${reservation.reference}`,
                reference: reservation.reference,
              },
            });
          }
        }
      }

      if (folio.invoice) {
        await tx.invoice.update({ where: { id: folio.invoice.id }, data: { totalAmount: billed, cashierName: scope.name } });
      }
      await tx.auditLog.create({
        data: {
          actorId: scope.userId,
          action: 'RECEPTION_FOLIO_CORRECTION',
          result: 'SUCCESS',
          targetId: folio.id,
          details: {
            reservationReference: reservation.reference,
            reason,
            changes,
            ...(stayChange ? { nights: stayChange.nights, checkOutDate: stayChange.checkOutDate.toISOString().slice(0, 10), previousCheckOutDate: reservation.checkOutDate.toISOString().slice(0, 10) } : {}),
            invoiceNumber: folio.invoice?.number ?? null,
            previousInvoiceTotal: folio.invoice?.totalAmount.toFixed(2) ?? null,
            total: billed.toFixed(2),
            takenFromCash: refunded.toFixed(2),
          },
        },
      });
      await notifyReceptionStaff(
        tx,
        [reservation.createdBy],
        `Montant corrigé sur ${reservation.reference} par ${scope.name} : nouveau total ${billed.toFixed(2)}. Motif : ${reason}`,
        scope.userId,
      );
      return { total: billed.toFixed(2), refunded: refunded.toFixed(2) };
    });

    return NextResponse.json({ correction: result });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
