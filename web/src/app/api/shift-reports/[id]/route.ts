import { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { hotelConfiguration } from '@/server/hotel';
import { convertToXaf } from '@/server/currency';

export const instant = false;

const schema = z.object({
  countedAmount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  reason: z.string().trim().min(5).max(300),
});

// La correction d'une caisse fermée est réservée à la direction : jamais à la personne qui tient la caisse.
const mayCorrect = (user: { platformAdmin: boolean; role: { code: string } | null }) => user.platformAdmin || user.role?.code === 'OWNER';

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ canCorrect: mayCorrect(session.user) });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    if (!mayCorrect(session.user)) throw new AppError(403, 'Seuls le propriétaire et le super administrateur peuvent corriger une caisse fermée.');
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Saisissez le montant réellement compté et le motif (5 caractères minimum).' }, { status: 400 });
    const { id } = await params;
    const configuration = await hotelConfiguration();
    const countedAmount = await convertToXaf(parsed.data.countedAmount, configuration.currency);

    const cash = await db.$transaction(async (tx) => {
      const report = await tx.receptionShiftReport.findUnique({ where: { id }, include: { cashSession: true } });
      if (!report) throw new AppError(404, 'Rapport introuvable.');
      const current = report.cashSession;
      if (current.status !== 'CLOSED' || current.expectedCash === null) throw new AppError(409, 'Seule une caisse fermée peut être corrigée.');
      const variance = countedAmount.sub(current.expectedCash);
      const summary = report.summary as Prisma.JsonObject & { cash: Prisma.JsonObject; corrections?: Prisma.JsonArray };
      const correction = {
        at: new Date().toISOString(),
        by: session.user.name,
        before: current.countedAmount?.toFixed(2) ?? null,
        after: countedAmount.toFixed(2),
        reason: parsed.data.reason,
      };
      const nextCash = { ...summary.cash, countedAmount: countedAmount.toFixed(2), variance: variance.toFixed(2) };
      const corrections = [...(summary.corrections ?? []), correction];
      await tx.cashSession.update({ where: { id: current.id }, data: { countedAmount, variance } });
      await tx.receptionShiftReport.update({ where: { id }, data: { summary: { ...summary, cash: nextCash, corrections } } });
      await tx.auditLog.create({
        data: { actorId: session.user.id, action: 'CASH_COUNT_CORRECTION', result: 'SUCCESS', targetId: current.id, details: { reportId: id, expectedCash: current.expectedCash.toFixed(2), ...correction } },
      });
      return { countedAmount: countedAmount.toFixed(2), variance: variance.toFixed(2), correction };
    });

    return NextResponse.json(cash);
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
