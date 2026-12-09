import { Prisma } from '@prisma/client';
import { AppError } from '@/server/policy';
import { forUpdateClause } from '@/server/sql-compat';

export const restaurantOrderInclude = {
  room: { select: { id: true, number: true } },
  reservation: {
    select: {
      id: true,
      reference: true,
      checkInDate: true,
      checkOutDate: true,
      client: { select: { name: true, phone: true } },
    },
  },
  lines: { orderBy: { name: 'asc' } },
  folioLine: { select: { id: true } },
  paymentMethod: { select: { id: true, code: true, name: true } },
} satisfies Prisma.RestaurantOrderInclude;

type RestaurantOrderWithDetails = Prisma.RestaurantOrderGetPayload<{ include: typeof restaurantOrderInclude }>;

export function presentRestaurantOrder(order: RestaurantOrderWithDetails) {
  return {
    ...order,
    totalAmount: order.totalAmount.toFixed(2),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    rejectedAt: order.rejectedAt?.toISOString() ?? null,
    preparedAt: order.preparedAt?.toISOString() ?? null,
    readyAt: order.readyAt?.toISOString() ?? null,
    servedAt: order.servedAt?.toISOString() ?? null,
    reservation: order.reservation ? {
      ...order.reservation,
      checkInDate: order.reservation.checkInDate.toISOString().slice(0, 10),
      checkOutDate: order.reservation.checkOutDate.toISOString().slice(0, 10),
    } : null,
    lines: order.lines.map((line) => ({
      ...line,
      unitPrice: line.unitPrice.toFixed(2),
      lineTotal: line.lineTotal.toFixed(2),
    })),
  };
}

export const drinkCategories = ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'] as const;
export const foodCategories = ['FOOD', 'STARTER', 'DESSERT'] as const;

/** Famille comptable d’une catégorie de la carte (rapports de caisse). */
export function categoryFamily(category: string): 'FOOD' | 'DRINK' | 'BREAKFAST' | 'OTHER' {
  if ((drinkCategories as readonly string[]).includes(category)) return 'DRINK';
  if ((foodCategories as readonly string[]).includes(category)) return 'FOOD';
  if (category === 'BREAKFAST') return 'BREAKFAST';
  return 'OTHER';
}

type Actor = { userId: string; name: string };

/**
 * Sortie de stock d’une commande : débite le dépôt ventes (stockQuantity) des
 * produits suivis, au moment où la consommation est enregistrée. Les produits
 * sans stock défini (plats préparés, forfaits) ne sont pas suivis.
 */
export async function consumeOrderStock(
  tx: Prisma.TransactionClient,
  order: { number: string; lines: { menuItemId: string | null; quantity: number; billingUnit: string }[] },
  actor: Actor,
) {
  const consumption = new Map<string, Prisma.Decimal>();
  for (const line of order.lines) {
    if (!line.menuItemId || line.billingUnit !== 'ITEM') continue;
    consumption.set(line.menuItemId, (consumption.get(line.menuItemId) ?? new Prisma.Decimal(0)).add(line.quantity));
  }
  for (const [menuItemId, quantity] of [...consumption.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM RestaurantMenuItem WHERE id = ${menuItemId} ${forUpdateClause()}`;
    const item = await tx.restaurantMenuItem.findUnique({ where: { id: menuItemId }, select: { id: true, name: true, stockQuantity: true, stockUnit: true } });
    if (!item || item.stockQuantity === null) continue;
    const next = item.stockQuantity.sub(quantity);
    if (next.lt(0)) throw new AppError(409, `Stock insuffisant pour ${item.name} : ${item.stockQuantity.toFixed(0)} ${item.stockUnit ?? 'unité(s)'} disponible(s) au dépôt ventes.`);
    await tx.restaurantMenuItem.update({ where: { id: item.id }, data: { stockQuantity: next } });
    await tx.restaurantStockMovement.create({ data: { menuItemId: item.id, type: 'SALE', depot: 'SALES', quantity, previousQuantity: item.stockQuantity, resultingQuantity: next, reference: order.number, createdBy: actor.userId, createdByName: actor.name } });
  }
}

/** Remet en stock exactement ce qu’une commande refusée avait débité. */
export async function restoreOrderStock(tx: Prisma.TransactionClient, orderNumber: string, actor: Actor, note: string) {
  const sales = await tx.restaurantStockMovement.findMany({ where: { type: 'SALE', reference: orderNumber }, select: { menuItemId: true, quantity: true } });
  const already = await tx.restaurantStockMovement.count({ where: { type: 'REVERSAL', reference: orderNumber } });
  if (!sales.length || already) return;
  for (const sale of [...sales].sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))) {
    await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM RestaurantMenuItem WHERE id = ${sale.menuItemId} ${forUpdateClause()}`;
    const item = await tx.restaurantMenuItem.findUnique({ where: { id: sale.menuItemId }, select: { id: true, stockQuantity: true } });
    if (!item) continue;
    const previous = item.stockQuantity ?? new Prisma.Decimal(0);
    const next = previous.add(sale.quantity);
    await tx.restaurantMenuItem.update({ where: { id: item.id }, data: { stockQuantity: next } });
    await tx.restaurantStockMovement.create({ data: { menuItemId: item.id, type: 'REVERSAL', depot: 'SALES', quantity: sale.quantity, previousQuantity: previous, resultingQuantity: next, reference: orderNumber, note, createdBy: actor.userId, createdByName: actor.name } });
  }
}
