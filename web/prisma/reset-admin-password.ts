import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { createInterface } from 'node:readline';
import { createDatabase } from '../src/lib/database';
import { z } from 'zod';

const db = createDatabase();

function ask(prompt: string) {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string>((resolve) => readline.question(prompt, (answer) => {
    readline.close();
    resolve(answer.trim());
  }));
}

function askPassword(prompt: string) {
  return new Promise<string>((resolve, reject) => {
    if (!process.stdin.isTTY || !process.stdin.setRawMode) {
      reject(new Error('Exécutez cette commande depuis un terminal interactif.'));
      return;
    }
    process.stdout.write(prompt);
    let value = '';
    const input = process.stdin;
    const finish = (error?: Error) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') return finish(new Error('Opération annulée.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

// Réinitialise le mot de passe d'un compte existant (admin hôtel, propriétaire, super admin…).
// À lancer sur le serveur où DATABASE_URL est configurée : npm run admin:reset-password
async function main() {
  const email = z.string().trim().email().max(191).safeParse((await ask('Adresse e-mail du compte : ')).toLowerCase());
  if (!email.success) throw new Error('Adresse e-mail invalide.');

  const user = await db.user.findUnique({
    where: { email: email.data },
    select: { id: true, name: true, email: true, active: true, platformAdmin: true, role: { select: { code: true } } },
  });
  if (!user) throw new Error('Aucun compte ne correspond à cette adresse e-mail.');

  const confirmation = (await ask(`Réinitialiser le mot de passe de ${user.name} (${user.email}, ${user.platformAdmin ? 'super admin' : user.role?.code ?? 'sans rôle'}) ? [oui/NON] : `)).toLowerCase();
  if (confirmation !== 'oui') throw new Error('Opération annulée.');

  const password = await askPassword('Nouveau mot de passe (12 caractères minimum, saisie masquée) : ');
  if (password.length < 12 || password.length > 128) throw new Error('Le mot de passe doit contenir entre 12 et 128 caractères.');
  const passwordConfirmation = await askPassword('Confirmer le nouveau mot de passe : ');
  if (password !== passwordConfirmation) throw new Error('Les mots de passe ne correspondent pas.');

  const passwordHash = await bcrypt.hash(password, 12);
  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.resetToken.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.create({
      data: { actorId: user.id, action: 'AUTH_CLI_PASSWORD_RESET', result: 'SUCCESS', targetId: user.id, details: { completedAt: now.toISOString(), source: 'cli' } },
    });
  });
  console.info(`Mot de passe réinitialisé pour ${user.email}. Toutes les sessions ouvertes ont été fermées.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Réinitialisation impossible.');
    process.exitCode = 1;
  })
  .finally(async () => db.$disconnect());
