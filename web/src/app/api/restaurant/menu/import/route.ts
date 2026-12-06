import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { parseProductFile, type ParsedProductRow } from '@/server/product-import';

export const instant = false;

const MAX_FILE_BYTES = 5 * 1024 * 1024;

const importSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(1),
  format: z.enum(['auto', 'xlsx', 'csv', 'sage']).default('auto'),
  mode: z.enum(['preview', 'apply']).default('preview'),
  stockDepot: z.enum(['MAIN', 'SALES']).default('MAIN'),
});

type Action = 'CREATE' | 'UPDATE' | 'REACTIVATE' | 'ERROR';
type PlannedRow = ParsedProductRow & { action: Action; matchedId: string | null; matchedName: string | null; stockApplied: boolean; stockSkippedReason: string | null };

const stockUnitFor = (category: string) => ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'].includes(category) ? 'bouteille(s)' : 'unité(s)';
const nameKey = (name: string) => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export async function POST(request: Request) {
  try {
    const scope = await authorizedScope('restaurant.menu.manage');
    const parsed = importSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Fichier d’import manquant ou invalide.' }, { status: 400 });
    const { fileName, contentBase64, format, mode, stockDepot } = parsed.data;
    const buffer = Buffer.from(contentBase64, 'base64');
    if (!buffer.length) return NextResponse.json({ error: 'Le fichier est vide.' }, { status: 400 });
    if (buffer.length > MAX_FILE_BYTES) return NextResponse.json({ error: 'Fichier trop volumineux (5 Mo maximum).' }, { status: 413 });

    let file;
    try { file = await parseProductFile(buffer, fileName, format); }
    catch (reason) { return NextResponse.json({ error: reason instanceof Error ? reason.message : 'Lecture du fichier impossible.' }, { status: 422 }); }

    const existing = await db.restaurantMenuItem.findMany({ select: { id: true, code: true, name: true, deletedAt: true, stockQuantity: true, mainStockQuantity: true, billingUnit: true } });
    const byCode = new Map(existing.filter((item) => item.code).map((item) => [item.code!.toLowerCase(), item]));
    const byName = new Map(existing.filter((item) => !item.deletedAt).map((item) => [nameKey(item.name), item]));
    const seenCodes = new Set<string>();
    const seenNames = new Set<string>();

    const plan: PlannedRow[] = file.rows.map((row) => {
      const errors = [...row.errors];
      const codeKey = row.code?.toLowerCase() ?? null;
      const key = nameKey(row.name);
      if (codeKey && seenCodes.has(codeKey)) errors.push('Référence en double dans le fichier');
      if (!codeKey && key && seenNames.has(key)) errors.push('Désignation en double dans le fichier');
      if (codeKey) seenCodes.add(codeKey);
      if (key) seenNames.add(key);
      const match = (codeKey ? byCode.get(codeKey) : undefined) ?? byName.get(key) ?? null;
      if (!match && row.price === null) errors.push('Prix de vente requis pour un nouveau produit');
      let stockApplied = false;
      let stockSkippedReason: string | null = null;
      if (row.quantity !== null && !errors.length) {
        const current = match ? (stockDepot === 'MAIN' ? match.mainStockQuantity : match.stockQuantity) : null;
        if (match?.billingUnit === 'ROOM_NIGHT') stockSkippedReason = 'Produit facturé par nuitée : pas de stock';
        else if (current !== null && current !== undefined) stockSkippedReason = 'Stock déjà défini : utilisez un inventaire ou un transfert';
        else stockApplied = true;
      }
      const action: Action = errors.length ? 'ERROR' : !match ? 'CREATE' : match.deletedAt ? 'REACTIVATE' : 'UPDATE';
      return { ...row, errors, action, matchedId: match?.id ?? null, matchedName: match?.name ?? null, stockApplied, stockSkippedReason };
    });

    const summary = {
      total: plan.length,
      create: plan.filter((row) => row.action === 'CREATE').length,
      update: plan.filter((row) => row.action === 'UPDATE').length,
      reactivate: plan.filter((row) => row.action === 'REACTIVATE').length,
      errors: plan.filter((row) => row.action === 'ERROR').length,
      stock: plan.filter((row) => row.stockApplied).length,
    };

    if (mode === 'preview') {
      return NextResponse.json({ format: file.format, headerDetected: file.headerDetected, unknownHeaders: file.unknownHeaders, stockDepot, summary, rows: plan });
    }

    const applicable = plan.filter((row) => row.action !== 'ERROR');
    if (!applicable.length) return NextResponse.json({ error: 'Aucune ligne valide à importer.' }, { status: 422 });

    const reference = `IMPORT-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8).toUpperCase()}`;
    await db.$transaction(async (tx) => {
      for (const row of applicable) {
        const amount = (value: number | null) => value === null ? undefined : new Prisma.Decimal(value).toDecimalPlaces(2);
        let itemId: string;
        if (row.action === 'CREATE') {
          const created = await tx.restaurantMenuItem.create({ data: {
            code: row.code ?? `PRD-${randomUUID().toUpperCase()}`,
            name: row.name,
            description: row.description,
            category: row.category,
            billingUnit: 'ITEM',
            price: amount(row.price)!,
            purchasePrice: amount(row.purchasePrice),
            stockUnit: row.unit,
          } });
          itemId = created.id;
        } else {
          const updated = await tx.restaurantMenuItem.update({ where: { id: row.matchedId! }, data: {
            name: row.name,
            ...(row.code ? { code: row.code } : {}),
            ...(row.categoryLabel ? { category: row.category } : {}),
            ...(row.description ? { description: row.description } : {}),
            ...(row.price !== null ? { price: amount(row.price) } : {}),
            ...(row.purchasePrice !== null ? { purchasePrice: amount(row.purchasePrice) } : {}),
            ...(row.unit ? { stockUnit: row.unit } : {}),
            ...(row.action === 'REACTIVATE' ? { deletedAt: null, active: true } : {}),
          } });
          itemId = updated.id;
        }
        if (row.stockApplied && row.quantity !== null) {
          const quantity = new Prisma.Decimal(row.quantity).toDecimalPlaces(2);
          const item = await tx.restaurantMenuItem.findUniqueOrThrow({ where: { id: itemId } });
          const previous = stockDepot === 'MAIN' ? item.mainStockQuantity : item.stockQuantity;
          if (previous !== null) continue;
          await tx.restaurantMenuItem.update({ where: { id: itemId }, data: {
            ...(stockDepot === 'MAIN' ? { mainStockQuantity: quantity } : { stockQuantity: quantity }),
            ...(item.stockUnit === null ? { stockUnit: stockUnitFor(item.category) } : {}),
          } });
          await tx.restaurantStockMovement.create({ data: {
            menuItemId: itemId,
            type: 'ADJUSTMENT',
            depot: stockDepot,
            quantity,
            previousQuantity: null,
            resultingQuantity: quantity,
            unitCost: amount(row.purchasePrice) ?? item.purchasePrice ?? null,
            reference,
            note: `Stock initial importé (${fileName})`.slice(0, 500),
            createdBy: scope.userId,
            createdByName: scope.name,
          } });
        }
      }
      await tx.auditLog.create({ data: {
        actorId: scope.userId,
        action: 'RESTAURANT_MENU_IMPORT',
        result: 'SUCCESS',
        targetId: null,
        details: { reference, fileName, format: file.format, stockDepot, ...summary },
      } });
    }, { timeout: 120000, maxWait: 10000 });

    return NextResponse.json({ reference, summary }, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Une référence du fichier est déjà utilisée par un autre produit.' }, { status: 409 });
    }
    throw error;
  }
}
