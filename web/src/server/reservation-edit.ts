import type { Prisma } from '@prisma/client';
import { DEFAULT_BREAKFAST_PRICE_XAF } from '@/features/reception/domain';
import { countNights } from '@/server/reception';

type Client = Prisma.TransactionClient;

export const commissionKey = (reservationId: string) => `COMMISSION-${reservationId}`;

export function parseCommissionDescription(description: string | null) {
  const match = description?.match(/Bénéficiaire: (.*?) · Tél: (.*)$/);
  return { name: match?.[1] ?? '', phone: match?.[2] ?? '' };
}

export async function breakfastUnitPrice(tx: Client) {
  const item = await tx.restaurantMenuItem.findUnique({ where: { code: 'BREAKFAST_ROOM_NIGHT' } });
  return item?.active ? item.price : DEFAULT_BREAKFAST_PRICE_XAF;
}

// La ligne de petit-déjeuner n'est pas typée : on la retrouve par le montant consigné
// dans le journal à la création ou à la dernière modification de la réservation.
export async function findBreakfastLine(tx: Client, reservationId: string, folioId: string) {
  const events = await tx.auditLog.findMany({
    where: { targetId: reservationId, action: { in: ['RECEPTION_RESERVATION_CREATE', 'RECEPTION_RESERVATION_UPDATE'] } },
    orderBy: { createdAt: 'desc' },
    select: { details: true },
  });
  const amount = events
    .map((event) => (event.details as { breakfastAmount?: string } | null)?.breakfastAmount)
    .find((value) => value !== undefined);
  if (!amount || Number(amount) <= 0) return null;
  return tx.folioLine.findFirst({
    where: { folioId, type: 'SERVICE', restaurantOrderId: null, amount },
    orderBy: { createdAt: 'asc' },
  });
}

export async function breakfastDaysFor(tx: Client, amount: Prisma.Decimal, checkInDate: Date, checkOutDate: Date) {
  const unit = Number(await breakfastUnitPrice(tx));
  const nights = Math.max(countNights(checkInDate, checkOutDate) || 1, 1);
  return Math.min(Math.max(Math.round(Number(amount) / unit) || 1, 1), nights);
}
