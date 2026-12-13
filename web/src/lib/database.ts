import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient as SqlitePrismaClient } from '@/generated/prisma-sqlite/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

export function createDatabase(url = process.env.DATABASE_URL) {
  const provider = process.env.DB_PROVIDER === 'sqlite' || url?.startsWith('file:') ? 'sqlite' : 'mysql';
  if (provider === 'sqlite') {
    if (!url) throw new Error('DATABASE_URL non configurée');
    const filePath = url.startsWith('file:') ? url.slice(5) : url;
    const adapter = new PrismaBetterSqlite3({ url: filePath === ':memory:' ? ':memory:' : filePath });
    return new SqlitePrismaClient({ adapter }) as unknown as PrismaClient;
  }
  if (!url) throw new Error('DATABASE_URL non configurée');
  const parsed = new URL(url);
  if (decodeURIComponent(parsed.username).toLowerCase() === 'root') throw new Error('Compte root interdit pour BLISS HÔTEL');
  const adapter = new PrismaMariaDb({ host: parsed.hostname, port: Number(parsed.port || 3306), user: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password), database: parsed.pathname.slice(1), connectionLimit: 5, initSql: 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci' });
  return new PrismaClient({ adapter });
}
