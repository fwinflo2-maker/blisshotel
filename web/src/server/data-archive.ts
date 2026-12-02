import 'server-only';

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { Prisma } from '@prisma/client';
import { db } from '@/server/db';
import { isSqliteProvider } from '@/server/sql-compat';

/**
 * Archive complète des données métier au format ZIP (un JSON par table +
 * manifeste). Les comptes, rôles, permissions, configuration de base et chambres
 * (catégories et prix) ne sont jamais effacés par la zone danger : ils restent
 * nécessaires pour utiliser l'application. Seules les données métier figurent
 * dans l'archive exportée.
 */

const ARCHIVE_DIR = path.join(process.cwd(), 'data', 'archives');
const ARCHIVE_FORMAT = 1;

const BUSINESS_MODELS = [
  'auditLog', 'notification', 'chatConversation', 'chatParticipant', 'chatMessage',
  'rateLimit', 'client', 'reservation', 'stay', 'folio',
  'folioLine', 'restaurantMenuItem', 'restaurantStockCount', 'restaurantStockMovement',
  'restaurantRecipeLine', 'restaurantTable', 'restaurantOrder', 'restaurantOrderLine',
  'invoice', 'restaurantPayment', 'cashSession', 'receptionShiftReport',
  'receptionShiftExpense', 'payment', 'housekeepingTask', 'housekeepingTaskAssignment',
  'roomStatusHistory', 'roomIncident',
] as const;

/**
 * Chambres et catégories : configuration de l'hôtel (numéros, prix de nuitée),
 * au même titre que les comptes. Jamais exportées ni effacées par la zone danger.
 * Une archive produite avant cette exclusion peut néanmoins les restaurer si les
 * tables correspondantes sont vides (effacement antérieur).
 */
const CONFIG_MODELS = ['roomCategory', 'room'] as const;

type BusinessModel = (typeof BUSINESS_MODELS)[number];
type ConfigModel = (typeof CONFIG_MODELS)[number];

type ReadDelegate = { findMany: () => Promise<Record<string, unknown>[]> };
type WriteDelegate = { deleteMany: () => Promise<unknown>; createMany: (args: { data: Record<string, unknown>[] }) => Promise<unknown> };

function readDelegate(model: string): ReadDelegate {
  return (db as unknown as Record<string, ReadDelegate>)[model];
}

function writeDelegate(tx: Prisma.TransactionClient, model: string): WriteDelegate {
  return (tx as unknown as Record<string, WriteDelegate>)[model];
}

function isDecimal(value: unknown): value is Prisma.Decimal {
  return Boolean(Prisma.Decimal.isDecimal?.(value)) || value instanceof Prisma.Decimal;
}

function serialize(value: unknown): unknown {
  if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString('base64') };
  if (value instanceof Date) return value.toISOString();
  if (isDecimal(value)) return value.toFixed(4);
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, serialize(item)]));
  }
  return value;
}

function deserialize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deserialize);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.$bytes === 'string') return Buffer.from(record.$bytes, 'base64');
    return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, deserialize(item)]));
  }
  return value;
}

async function tableRows(model: BusinessModel) {
  const rows = await readDelegate(model).findMany();
  return rows.map((row) => serialize(row) as Record<string, unknown>);
}

export async function createArchive(): Promise<{ fileName: string; buffer: Buffer; tables: Record<string, number> }> {
  const tables: Record<string, number> = {};
  const zip = new JSZip();
  for (const model of BUSINESS_MODELS) {
    const rows = await tableRows(model);
    tables[model] = rows.length;
    zip.file(`tables/${model}.json`, JSON.stringify(rows));
  }
  zip.file('manifest.json', JSON.stringify({
    format: ARCHIVE_FORMAT,
    exportedAt: new Date().toISOString(),
    tables: Object.keys(tables),
  }, null, 2));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return { fileName: `bliss-archive-${stamp}.zip`, buffer, tables };
}

export async function saveArchive(buffer: Buffer, fileName: string) {
  await mkdir(ARCHIVE_DIR, { recursive: true });
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  await writeFile(path.join(ARCHIVE_DIR, safe), buffer);
  return safe;
}

export async function listArchives() {
  await mkdir(ARCHIVE_DIR, { recursive: true });
  const files = await readdir(ARCHIVE_DIR).catch(() => [] as string[]);
  const result: { name: string; size: number; modifiedAt: string }[] = [];
  for (const name of files.filter((file) => file.endsWith('.zip')).sort().reverse()) {
    try {
      const { stat } = await import('node:fs/promises');
      const info = await stat(path.join(ARCHIVE_DIR, name));
      result.push({ name, size: info.size, modifiedAt: info.mtime.toISOString() });
    } catch { /* fichier illisible : ignoré */ }
  }
  return result;
}

export async function readArchive(name: string): Promise<Buffer | null> {
  const safe = path.basename(name);
  if (!safe.endsWith('.zip')) return null;
  try {
    return await readFile(path.join(ARCHIVE_DIR, safe));
  } catch {
    return null;
  }
}

/** Supprime toutes les données métier en conservant comptes, rôles et configuration. */
export async function wipeBusinessData() {
  await db.$transaction(async (tx) => {
    if (isSqliteProvider()) await tx.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
    else await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
    for (const model of BUSINESS_MODELS) {
      await writeDelegate(tx, model).deleteMany();
    }
    if (isSqliteProvider()) await tx.$executeRawUnsafe('PRAGMA foreign_keys = ON');
    else await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
  });
}

/** Restaure les tables métier depuis un buffer ZIP produit par createArchive(). */
export async function restoreArchive(buffer: Buffer): Promise<{ restored: Record<string, number> }> {
  const zip = await JSZip.loadAsync(buffer);
  const restored: Record<string, number> = {};
  const pending: { model: BusinessModel; rows: Record<string, unknown>[] }[] = [];
  for (const model of BUSINESS_MODELS) {
    const file = zip.file(`tables/${model}.json`);
    if (!file) continue;
    const rows = deserialize(JSON.parse(await file.async('string'))) as Record<string, unknown>[];
    pending.push({ model, rows });
  }
  if (!pending.length) throw new Error('Archive invalide : aucune table reconnue.');
  await db.$transaction(async (tx) => {
    if (isSqliteProvider()) await tx.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
    else await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
    for (const { model, rows } of pending) {
      const delegate = writeDelegate(tx, model);
      await delegate.deleteMany();
      if (rows.length) await delegate.createMany({ data: rows });
      restored[model] = rows.length;
    }
    // Chambres et catégories : configuration préservée. Restaurées depuis une
    // archive seulement si la table est vide (effacement antérieur à l'exclusion).
    for (const model of CONFIG_MODELS) {
      const file = zip.file(`tables/${model}.json`);
      if (!file) continue;
      const counter = (tx as unknown as Record<ConfigModel, { count: () => Promise<number> }>)[model];
      if (await counter.count() > 0) continue;
      const rows = deserialize(JSON.parse(await file.async('string'))) as Record<string, unknown>[];
      if (rows.length) {
        await writeDelegate(tx, model).createMany({ data: rows });
        restored[model] = rows.length;
      }
    }
    if (isSqliteProvider()) await tx.$executeRawUnsafe('PRAGMA foreign_keys = ON');
    else await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
  });
  return { restored };
}
