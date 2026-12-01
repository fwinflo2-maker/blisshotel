// Génère prisma/schema.sqlite.prisma à partir de prisma/schema.prisma :
// - provider sqlite + url file:...
// - suppression des attributs @db.* (types natifs MySQL non supportés par SQLite)
// - sortie du client dans src/generated/prisma-sqlite
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'prisma', 'schema.prisma'), 'utf8');

const sqlite = source
  .replace(/provider = "mysql"/, 'provider = "sqlite"')
  .replace(/generator client \{\s*provider = "prisma-client-js"\s*\}/, `generator client {\n  provider = "prisma-client"\n  output = "../src/generated/prisma-sqlite"\n}`)
  .replace(/\s@db\.[A-Za-z]+(\([^)]*\))?/g, '');

if (!sqlite.includes('provider = "sqlite"')) throw new Error('provider sqlite non injecté');
if (sqlite.includes('@db.')) throw new Error('attributs @db restants');
if (!sqlite.includes('output = "../src/generated/prisma-sqlite"')) throw new Error('output client non injecté');

writeFileSync(join(root, 'prisma', 'schema.sqlite.prisma'), sqlite);
console.log('prisma/schema.sqlite.prisma généré');
