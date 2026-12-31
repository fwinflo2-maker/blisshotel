import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError, assertPermission, type Scope } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { hotelDateKey, parseDateOnly, parseHotelDateTime } from '@/server/reception';
import { forUpdateClause } from '@/server/sql-compat';
import { isMonthKey, monthLabel, monthWindow } from '@/features/payroll/domain';

export const instant = false;

const month = z.string().refine(isMonthKey, 'Mois invalide.');
const money = z.string().trim().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/, 'Montant invalide.');
const id = z.string().min(1).max(191);
const employeeFields = {
  name: z.string().trim().min(2).max(160),
  position: z.string().trim().max(100).optional(),
  monthlySalary: money.or(z.literal('')).optional(),
};

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('createEmployee'), ...employeeFields }),
  z.object({ action: z.literal('updateEmployee'), employeeId: id, active: z.boolean(), ...employeeFields }),
  z.object({ action: z.literal('setSalary'), employeeId: id, month, amount: money, note: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal('prepareMonth'), month }),
  z.object({ action: z.literal('validate'), entryId: id }),
  z.object({ action: z.literal('unvalidate'), entryId: id }),
  z.object({ action: z.literal('validateMonth'), month }),
  z.object({ action: z.literal('pay'), entryId: id, amount: money, paidOn: z.string(), paymentMethodId: id, note: z.string().trim().max(200).optional(), idempotencyKey: z.string().min(8).max(100) }),
  z.object({ action: z.literal('deletePayment'), paymentId: id }),
]);

const zero = () => new Prisma.Decimal(0);

export async function GET(request: Request) {
  try {
    const scope = await authorizedScope('payroll.view');
    const configuration = await hotelConfiguration();
    const today = hotelDateKey(new Date(), configuration.timezone);
    const requested = new URL(request.url).searchParams.get('end') ?? '';
    const months = monthWindow(isMonthKey(requested) ? requested : today.slice(0, 7), 12);
    const [first, last] = [months[0], months[months.length - 1]];
    const [year, lastMonth] = last.split('-').map(Number);
    const after = new Date(Date.UTC(year, lastMonth, 1)).toISOString().slice(0, 10);
    const from = parseHotelDateTime(`${first}-01T00:00`, configuration.timezone);
    const until = parseHotelDateTime(`${after}T00:00`, configuration.timezone);

    const [employees, methods, everything, paidInWindow, roomReceipts, restaurantReceipts] = await Promise.all([
      db.employee.findMany({
        orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
        include: { entries: { where: { month: { gte: first, lte: last } }, include: { payments: { orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }], include: { paymentMethod: { select: { name: true } } } } } } },
      }),
      db.paymentMethod.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      // La dette porte sur tous les mois, pas seulement ceux affichés.
      db.salaryEntry.findMany({ select: { employeeId: true, amount: true, validatedAt: true, payments: { select: { amount: true } } } }),
      db.salaryPayment.findMany({ where: { paidOn: { gte: parseDateOnly(`${first}-01`), lt: parseDateOnly(after) } }, select: { amount: true, paidOn: true } }),
      // Même définition des encaissements que le tableau de bord comptable.
      db.payment.findMany({ where: { createdAt: { gte: from, lt: until }, restaurantOrderId: null, OR: [{ amount: { gt: 0 } }, { folioId: { not: null } }] }, select: { amount: true, createdAt: true } }),
      db.restaurantOrder.findMany({ where: { paidAt: { gte: from, lt: until } }, select: { totalAmount: true, paidAt: true } }),
    ]);

    const debts = new Map<string, Prisma.Decimal>();
    let pending = 0;
    for (const entry of everything) {
      const rest = entry.amount.sub(entry.payments.reduce((sum, payment) => sum.add(payment.amount), zero()));
      if (rest.gt(0)) debts.set(entry.employeeId, (debts.get(entry.employeeId) ?? zero()).add(rest));
      if (!entry.validatedAt && entry.amount.gt(0)) pending += 1;
    }
    const totals = new Map(months.map((key) => [key, { revenue: zero(), salaries: zero() }]));
    for (const payment of roomReceipts) { const row = totals.get(hotelDateKey(payment.createdAt, configuration.timezone).slice(0, 7)); if (row) row.revenue = row.revenue.add(payment.amount); }
    for (const order of restaurantReceipts) { const row = totals.get(hotelDateKey(order.paidAt!, configuration.timezone).slice(0, 7)); if (row) row.revenue = row.revenue.add(order.totalAmount); }
    for (const payment of paidInWindow) { const row = totals.get(payment.paidOn.toISOString().slice(0, 7)); if (row) row.salaries = row.salaries.add(payment.amount); }

    return NextResponse.json({
      today,
      months,
      paymentMethods: methods,
      pending,
      debt: [...debts.values()].reduce((sum, value) => sum.add(value), zero()).toFixed(2),
      totals: months.map((key) => ({ month: key, revenue: totals.get(key)!.revenue.toFixed(2), salaries: totals.get(key)!.salaries.toFixed(2) })),
      can: { manage: scope.permissions.includes('payroll.manage'), validate: scope.permissions.includes('payroll.validate') },
      employees: employees.map((employee) => ({
        id: employee.id,
        name: employee.name,
        position: employee.position,
        monthlySalary: employee.monthlySalary?.toFixed(2) ?? null,
        active: employee.active,
        debt: (debts.get(employee.id) ?? zero()).toFixed(2),
        entries: employee.entries.map((entry) => ({
          id: entry.id,
          month: entry.month,
          amount: entry.amount.toFixed(2),
          paid: entry.payments.reduce((sum, payment) => sum.add(payment.amount), zero()).toFixed(2),
          note: entry.note,
          validatedAt: entry.validatedAt,
          validatedByName: entry.validatedByName,
          payments: entry.payments.map((payment) => ({ id: payment.id, amount: payment.amount.toFixed(2), paidOn: payment.paidOn.toISOString().slice(0, 10), method: payment.paymentMethod?.name ?? null, note: payment.note, by: payment.createdByName })),
        })),
      })),
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** Verrouille la ligne de salaire : deux versements simultanés ne peuvent pas dépasser le dû. */
async function lockedEntry(tx: Prisma.TransactionClient, entryId: string) {
  await tx.$queryRaw`SELECT id FROM SalaryEntry WHERE id = ${entryId} ${forUpdateClause()}`;
  const entry = await tx.salaryEntry.findUnique({ where: { id: entryId }, include: { employee: { select: { name: true } }, payments: { select: { amount: true } } } });
  if (!entry) throw new AppError(404, 'Salaire introuvable.');
  return { ...entry, paid: entry.payments.reduce((sum, payment) => sum.add(payment.amount), zero()) };
}

async function run(tx: Prisma.TransactionClient, scope: Scope, input: z.infer<typeof schema>) {
  const audit = (action: string, targetId: string, details: Prisma.InputJsonObject) =>
    tx.auditLog.create({ data: { actorId: scope.userId, action, result: 'SUCCESS', targetId, details } });
  const salaryOf = (value?: string) => value ? new Prisma.Decimal(value) : null;
  const validation = { validatedAt: new Date(), validatedById: scope.userId, validatedByName: scope.name };
  const cleared = { validatedAt: null, validatedById: null, validatedByName: null };

  switch (input.action) {
    case 'createEmployee':
    case 'updateEmployee': {
      const data = { name: input.name, position: input.position || null, monthlySalary: salaryOf(input.monthlySalary) };
      const employee = input.action === 'createEmployee'
        ? await tx.employee.create({ data })
        : await tx.employee.update({ where: { id: input.employeeId }, data: { ...data, active: input.active } });
      await audit('PAYROLL_EMPLOYEE_SAVED', employee.id, { name: employee.name, monthlySalary: input.monthlySalary ?? null });
      return;
    }
    case 'setSalary': {
      const amount = new Prisma.Decimal(input.amount);
      const existing = await tx.salaryEntry.findUnique({ where: { employeeId_month: { employeeId: input.employeeId, month: input.month } }, select: { id: true } });
      if (!existing) {
        const entry = await tx.salaryEntry.create({ data: { employeeId: input.employeeId, month: input.month, amount, note: input.note || null } });
        await audit('PAYROLL_SALARY_SET', entry.id, { month: input.month, amount: input.amount });
        return;
      }
      const entry = await lockedEntry(tx, existing.id);
      if (amount.lt(entry.paid)) throw new AppError(409, 'Le salaire ne peut pas être inférieur aux sommes déjà versées.');
      // Un montant modifié doit être revalidé.
      await tx.salaryEntry.update({ where: { id: entry.id }, data: { amount, note: input.note || null, ...(amount.equals(entry.amount) ? {} : cleared) } });
      await audit('PAYROLL_SALARY_SET', entry.id, { month: input.month, previous: entry.amount.toFixed(2), amount: input.amount });
      return;
    }
    case 'prepareMonth': {
      const employees = await tx.employee.findMany({ where: { active: true, monthlySalary: { gt: 0 }, entries: { none: { month: input.month } } }, select: { id: true, monthlySalary: true } });
      if (!employees.length) throw new AppError(409, `Aucun salaire à préparer pour ${monthLabel(input.month)}.`);
      await tx.salaryEntry.createMany({ data: employees.map((employee) => ({ employeeId: employee.id, month: input.month, amount: employee.monthlySalary! })) });
      await audit('PAYROLL_MONTH_PREPARED', input.month, { count: employees.length });
      return;
    }
    case 'validate': {
      const entry = await lockedEntry(tx, input.entryId);
      if (!entry.amount.gt(0)) throw new AppError(409, 'Saisissez un salaire supérieur à zéro avant de le valider.');
      await tx.salaryEntry.update({ where: { id: entry.id }, data: validation });
      await audit('PAYROLL_SALARY_VALIDATED', entry.id, { employee: entry.employee.name, month: entry.month, amount: entry.amount.toFixed(2) });
      return;
    }
    case 'unvalidate': {
      const entry = await lockedEntry(tx, input.entryId);
      await tx.salaryEntry.update({ where: { id: entry.id }, data: cleared });
      await audit('PAYROLL_SALARY_UNVALIDATED', entry.id, { employee: entry.employee.name, month: entry.month });
      return;
    }
    case 'validateMonth': {
      const waiting = await tx.salaryEntry.findMany({ where: { month: input.month, validatedAt: null, amount: { gt: 0 } }, select: { id: true, amount: true } });
      if (!waiting.length) throw new AppError(409, `Aucun salaire à valider pour ${monthLabel(input.month)}.`);
      for (const entry of waiting) {
        await tx.salaryEntry.update({ where: { id: entry.id }, data: validation });
        await audit('PAYROLL_SALARY_VALIDATED', entry.id, { month: input.month, amount: entry.amount.toFixed(2) });
      }
      return;
    }
    case 'pay': {
      const amount = new Prisma.Decimal(input.amount);
      if (!amount.gt(0)) throw new AppError(400, 'Le versement doit être supérieur à zéro.');
      const entry = await lockedEntry(tx, input.entryId);
      if (!entry.validatedAt) throw new AppError(409, 'Ce salaire doit d’abord être validé.');
      const rest = entry.amount.sub(entry.paid);
      if (amount.gt(rest)) throw new AppError(409, `Le versement dépasse le reste à payer (${rest.toFixed(0)} FCFA).`);
      const method = await tx.paymentMethod.findFirst({ where: { id: input.paymentMethodId, active: true }, select: { id: true } });
      if (!method) throw new AppError(400, 'Ce moyen de paiement est inactif ou invalide.');
      const payment = await tx.salaryPayment.create({ data: { entryId: entry.id, amount, paidOn: parseDateOnly(input.paidOn), paymentMethodId: method.id, note: input.note || null, idempotencyKey: input.idempotencyKey, createdById: scope.userId, createdByName: scope.name } });
      await audit('PAYROLL_PAYMENT', payment.id, { employee: entry.employee.name, month: entry.month, amount: input.amount, paidOn: input.paidOn });
      return;
    }
    case 'deletePayment': {
      const payment = await tx.salaryPayment.findUnique({ where: { id: input.paymentId } });
      if (!payment) throw new AppError(404, 'Versement introuvable.');
      await tx.salaryPayment.delete({ where: { id: payment.id } });
      await audit('PAYROLL_PAYMENT_DELETED', payment.id, { entryId: payment.entryId, amount: payment.amount.toFixed(2), paidOn: payment.paidOn.toISOString().slice(0, 10), note: payment.note });
    }
  }
}

export async function POST(request: Request) {
  try {
    const scope = await authorizedScope('payroll.view');
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Saisie invalide.' }, { status: 400 });
    const input = parsed.data;
    assertPermission(scope, ['validate', 'unvalidate', 'validateMonth', 'deletePayment'].includes(input.action) ? 'payroll.validate' : 'payroll.manage');
    if (input.action === 'pay') {
      const configuration = await hotelConfiguration();
      parseDateOnly(input.paidOn);
      if (input.paidOn > hotelDateKey(new Date(), configuration.timezone)) throw new AppError(400, 'La date de versement ne peut pas être dans le futur.');
    }
    await db.$transaction((tx) => run(tx, scope, input), { timeout: 30000 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Cette opération a déjà été enregistrée, ou ce nom existe déjà.' }, { status: 409 });
    }
    throw error;
  }
}
