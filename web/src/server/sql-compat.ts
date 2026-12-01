import { Prisma } from '@prisma/client';

export function isSqliteProvider() {
  return process.env.DB_PROVIDER === 'sqlite' || (process.env.DATABASE_URL ?? '').startsWith('file:');
}

// SQLite n'a pas de SELECT ... FOR UPDATE : une transaction Prisma y est déjà
// sérialisée (un seul écrivain), le verrou est donc inutile.
export function forUpdateClause() {
  return isSqliteProvider() ? Prisma.empty : Prisma.sql` FOR UPDATE`;
}

// Équivalent portable de :
//   LEFT(col, CHAR_LENGTH(prefix)) COLLATE utf8mb4_unicode_ci = prefix COLLATE utf8mb4_unicode_ci
// MySQL : comparaison insensible à la casse via collation unicode_ci.
// SQLite : substr + COLLATE NOCASE (ASCII, suffisant pour nos préfixes internes).
export function prefixEquals(column: string, prefix: string) {
  const col = Prisma.raw(column);
  return isSqliteProvider()
    ? Prisma.sql`substr(${col}, 1, length(${prefix})) = ${prefix} COLLATE NOCASE`
    : Prisma.sql`LEFT(${col}, CHAR_LENGTH(${prefix})) COLLATE utf8mb4_unicode_ci = ${prefix} COLLATE utf8mb4_unicode_ci`;
}
