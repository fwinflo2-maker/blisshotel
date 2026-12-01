// Génère les deux clients Prisma : MariaDB (@prisma/client) et SQLite (src/generated/prisma-sqlite).
import { spawnSync } from 'node:child_process';

function run(args, env = {}) {
  const result = spawnSync('npx', ['prisma', ...args], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(['generate']);
run(['generate'], { DB_PROVIDER: 'sqlite' });
