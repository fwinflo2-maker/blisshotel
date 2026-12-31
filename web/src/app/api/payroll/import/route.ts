import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { hotelDateKey, parseDateOnly } from '@/server/reception';
import { parsePayrollWorkbook } from '@/server/payroll-import';

export const instant = false;

const schema = z.object({ fileName: z.string().trim().min(1).max(200), contentBase64: z.string().min(1).max(7_000_000) });

/**
 * Reprise du classeur Excel. N'écrase rien : un mois déjà saisi pour un employé est ignoré.
 * Les salaires repris restent « à valider » ; les avances déjà versées sont datées de la fin du mois.
 */
export async function POST(request: Request) {
  try {
    const scope = await authorizedScope('payroll.manage');
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Fichier manquant, ou trop volumineux (5 Mo maximum).' }, { status: 400 });
    let rows;
    try { rows = await parsePayrollWorkbook(Buffer.from(parsed.data.contentBase64, 'base64')); }
    catch (reason) { return NextResponse.json({ error: reason instanceof Error ? reason.message : 'Lecture du fichier impossible.' }, { status: 422 }); }
    if (!rows.length) return NextResponse.json({ error: 'Aucune feuille mensuelle reconnue (ex. « Septembre 2026 »).' }, { status: 422 });

    const configuration = await hotelConfiguration();
    const today = hotelDateKey(new Date(), configuration.timezone);
    const monthEnd = (month: string) => {
      const [year, index] = month.split('-').map(Number);
      const end = new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
      return end > today ? today : end;
    };

    const summary = await db.$transaction(async (tx) => {
      const counts = { employees: 0, salaries: 0, advances: 0, skipped: 0 };
      const known = new Map((await tx.employee.findMany({ select: { id: true, name: true } })).map((employee) => [employee.name.toLowerCase(), employee.id]));
      for (const row of [...rows].sort((a, b) => a.month.localeCompare(b.month))) {
        const usual = row.salary ? new Prisma.Decimal(row.salary) : null;
        let employeeId = known.get(row.name.toLowerCase());
        if (!employeeId) {
          employeeId = (await tx.employee.create({ data: { name: row.name, position: row.position, monthlySalary: usual } })).id;
          known.set(row.name.toLowerCase(), employeeId);
          counts.employees += 1;
        } else if (usual) await tx.employee.update({ where: { id: employeeId }, data: { monthlySalary: usual } });
        // Ni salaire ni avance : rien à reprendre pour ce mois.
        const advanced = row.advances.reduce((sum, value) => sum + value, 0);
        if (!row.salary && !advanced) continue;
        if (await tx.salaryEntry.findUnique({ where: { employeeId_month: { employeeId, month: row.month } }, select: { id: true } })) { counts.skipped += 1; continue; }
        const entry = await tx.salaryEntry.create({ data: { employeeId, month: row.month, amount: new Prisma.Decimal(Math.max(row.salary ?? 0, advanced)), note: (row.salary ?? 0) < advanced ? 'Avances supérieures au salaire saisi dans Excel' : row.note } });
        counts.salaries += 1;
        for (const [position, value] of row.advances.entries()) {
          await tx.salaryPayment.create({ data: { entryId: entry.id, amount: new Prisma.Decimal(value), paidOn: parseDateOnly(monthEnd(row.month)), note: 'Reprise Excel', idempotencyKey: `IMPORT-${entry.id}-${position}`, createdById: scope.userId, createdByName: scope.name } });
          counts.advances += 1;
        }
      }
      await tx.auditLog.create({ data: { actorId: scope.userId, action: 'PAYROLL_IMPORT', result: 'SUCCESS', targetId: null, details: { fileName: parsed.data.fileName, ...counts } } });
      return counts;
    }, { timeout: 120000, maxWait: 10000 });

    return NextResponse.json(summary, { status: 201 });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
