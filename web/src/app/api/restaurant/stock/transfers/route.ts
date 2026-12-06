import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { scopeFor } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { forUpdateClause } from '@/server/sql-compat';

export const instant = false;

// Opérations entre les deux dépôts du bar-restaurant :
//   PURCHASE = achat fournisseur, entrée au dépôt principal
//   TO_SALES = transfert du dépôt principal vers le dépôt ventes Blisshotel
//   TO_MAIN  = retour du dépôt ventes vers le dépôt principal
const operationSchema = z.object({
  operation: z.enum(['PURCHASE', 'TO_SALES', 'TO_MAIN']),
  lines: z.array(z.object({
    menuItemId: z.string().min(1),
    quantity: z.coerce.number().finite().positive().max(1000000),
    unitCost: z.coerce.number().finite().min(0).max(100000000).optional().nullable(),
  })).min(1).max(100),
  reference: z.string().trim().max(100).optional(),
  supplier: z.string().trim().max(160).optional(),
  note: z.string().trim().max(400).optional(),
  updatePurchasePrice: z.boolean().default(true),
});

const viewPermissions = ['restaurant.stock.view', 'restaurant.stock.manage', 'restaurant.reports.view', 'restaurant.menu.manage'];
const drinkCategories = ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'];
const decimal = (value: Prisma.Decimal | null) => value?.toFixed(2) ?? null;

export async function GET() {
  try {
    const scope = await scopeFor();
    if (!scope.permissions.some((permission) => viewPermissions.includes(permission))) throw new AppError(403, 'Vous ne pouvez pas consulter les dépôts.');
    const [items, movements] = await Promise.all([
      db.restaurantMenuItem.findMany({
        where: { billingUnit: 'ITEM', OR: [{ deletedAt: null }, { stockQuantity: { not: null } }, { mainStockQuantity: { not: null } }] },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
        select: { id: true, code: true, name: true, category: true, active: true, deletedAt: true, stockUnit: true, purchasePrice: true, price: true, stockQuantity: true, mainStockQuantity: true, stockAlertAt: true },
      }),
      db.restaurantStockMovement.findMany({
        where: { OR: [{ depot: 'MAIN' }, { type: { in: ['TRANSFER_IN', 'TRANSFER_OUT'] } }] },
        include: { menuItem: { select: { id: true, name: true, stockUnit: true } } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
    ]);
    const valuation = (depot: 'MAIN' | 'SALES') => items.reduce((sum, item) => {
      const quantity = depot === 'MAIN' ? item.mainStockQuantity : item.stockQuantity;
      return quantity && item.purchasePrice ? sum.add(quantity.mul(item.purchasePrice)) : sum;
    }, new Prisma.Decimal(0)).toFixed(2);
    return NextResponse.json({
      canManage: scope.permissions.includes('restaurant.stock.manage') && scope.roleCode !== 'BAR_SERVER',
      depots: {
        MAIN: { label: 'Dépôt principal', valuation: valuation('MAIN'), tracked: items.filter((item) => item.mainStockQuantity !== null).length },
        SALES: { label: 'Dépôt ventes Blisshotel', valuation: valuation('SALES'), tracked: items.filter((item) => item.stockQuantity !== null).length },
      },
      items: items.map((item) => ({
        ...item,
        isDrink: drinkCategories.includes(item.category),
        deleted: item.deletedAt !== null,
        deletedAt: undefined,
        price: item.price.toFixed(2),
        purchasePrice: decimal(item.purchasePrice),
        stockQuantity: decimal(item.stockQuantity),
        mainStockQuantity: decimal(item.mainStockQuantity),
        stockAlertAt: decimal(item.stockAlertAt),
      })),
      movements: movements.map((movement) => ({
        id: movement.id,
        type: movement.type,
        depot: movement.depot,
        quantity: movement.quantity.toFixed(2),
        previousQuantity: decimal(movement.previousQuantity),
        resultingQuantity: decimal(movement.resultingQuantity),
        unitCost: decimal(movement.unitCost),
        reference: movement.reference,
        note: movement.note,
        createdByName: movement.createdByName,
        createdAt: movement.createdAt.toISOString(),
        menuItem: movement.menuItem,
      })),
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const scope = await scopeFor();
    if (scope.roleCode === 'BAR_SERVER' || !scope.permissions.includes('restaurant.stock.manage')) {
      throw new AppError(403, 'Seul le comptable (ou la direction) peut enregistrer des achats et des transferts entre dépôts.');
    }
    const parsed = operationSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Vérifiez les produits, les quantités et les coûts saisis.' }, { status: 400 });
    const { operation, lines, supplier, note, updatePurchasePrice } = parsed.data;
    const ids = lines.map((line) => line.menuItemId);
    if (new Set(ids).size !== ids.length) return NextResponse.json({ error: 'Un même produit apparaît sur plusieurs lignes : regroupez les quantités.' }, { status: 400 });

    const prefix = operation === 'PURCHASE' ? 'ACH' : 'TRF';
    const reference = parsed.data.reference || `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const fullNote = [operation === 'PURCHASE' && supplier ? `Fournisseur : ${supplier}` : null, note || null].filter(Boolean).join(' · ') || null;

    const result = await db.$transaction(async (tx) => {
      const processed: { name: string; quantity: string; from: string | null; to: string | null }[] = [];
      for (const line of [...lines].sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))) {
        await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM RestaurantMenuItem WHERE id = ${line.menuItemId} ${forUpdateClause()}`;
        const item = await tx.restaurantMenuItem.findUnique({ where: { id: line.menuItemId } });
        if (!item || item.deletedAt) throw new AppError(404, 'Un des produits est introuvable ou supprimé de la carte.');
        if (item.billingUnit !== 'ITEM') throw new AppError(409, `« ${item.name} » est facturé par nuitée : il n’a pas de stock.`);
        const quantity = new Prisma.Decimal(line.quantity).toDecimalPlaces(2);
        const unitCost = line.unitCost === null || line.unitCost === undefined ? null : new Prisma.Decimal(line.unitCost).toDecimalPlaces(2);
        const unit = item.stockUnit ?? (drinkCategories.includes(item.category) ? 'bouteille(s)' : 'unité(s)');
        const base = { menuItemId: item.id, quantity, reference, note: fullNote, createdBy: scope.userId, createdByName: scope.name };

        if (operation === 'PURCHASE') {
          const previous = item.mainStockQuantity;
          const resulting = (previous ?? new Prisma.Decimal(0)).add(quantity);
          await tx.restaurantMenuItem.update({ where: { id: item.id }, data: {
            mainStockQuantity: resulting,
            stockUnit: unit,
            ...(updatePurchasePrice && unitCost !== null ? { purchasePrice: unitCost } : {}),
          } });
          await tx.restaurantStockMovement.create({ data: { ...base, type: 'SUPPLY', depot: 'MAIN', previousQuantity: previous, resultingQuantity: resulting, unitCost: unitCost ?? item.purchasePrice } });
          processed.push({ name: item.name, quantity: quantity.toFixed(2), from: null, to: resulting.toFixed(2) });
          continue;
        }

        const fromDepot = operation === 'TO_SALES' ? 'MAIN' : 'SALES';
        const toDepot = operation === 'TO_SALES' ? 'SALES' : 'MAIN';
        const sourceBefore = fromDepot === 'MAIN' ? item.mainStockQuantity : item.stockQuantity;
        const targetBefore = toDepot === 'MAIN' ? item.mainStockQuantity : item.stockQuantity;
        const sourceLabel = fromDepot === 'MAIN' ? 'dépôt principal' : 'dépôt ventes';
        if (sourceBefore === null) throw new AppError(409, `Aucun stock n’est enregistré pour « ${item.name} » au ${sourceLabel}.`);
        if (sourceBefore.lt(quantity)) throw new AppError(409, `Stock insuffisant pour « ${item.name} » au ${sourceLabel} : ${sourceBefore.toFixed(2)} ${unit} disponible(s).`);
        const sourceAfter = sourceBefore.sub(quantity);
        const targetAfter = (targetBefore ?? new Prisma.Decimal(0)).add(quantity);
        await tx.restaurantMenuItem.update({ where: { id: item.id }, data: {
          stockUnit: unit,
          ...(fromDepot === 'MAIN' ? { mainStockQuantity: sourceAfter, stockQuantity: targetAfter } : { stockQuantity: sourceAfter, mainStockQuantity: targetAfter }),
        } });
        await tx.restaurantStockMovement.create({ data: { ...base, type: 'TRANSFER_OUT', depot: fromDepot, previousQuantity: sourceBefore, resultingQuantity: sourceAfter, unitCost: item.purchasePrice } });
        await tx.restaurantStockMovement.create({ data: { ...base, type: 'TRANSFER_IN', depot: toDepot, previousQuantity: targetBefore, resultingQuantity: targetAfter, unitCost: item.purchasePrice } });
        processed.push({ name: item.name, quantity: quantity.toFixed(2), from: sourceAfter.toFixed(2), to: targetAfter.toFixed(2) });
      }
      await tx.auditLog.create({ data: {
        actorId: scope.userId,
        action: operation === 'PURCHASE' ? 'RESTAURANT_STOCK_PURCHASE' : 'RESTAURANT_STOCK_TRANSFER',
        result: 'SUCCESS',
        targetId: null,
        details: { operation, reference, supplier: supplier ?? null, note: note ?? null, lines: processed },
      } });
      return processed;
    }, { timeout: 30000, maxWait: 10000 });

    return NextResponse.json({ reference, lines: result }, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
