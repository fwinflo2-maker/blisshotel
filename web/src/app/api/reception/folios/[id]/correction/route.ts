import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { applyFolioCorrection } from '@/server/folio-correction';

export const instant = false;

const schema = z.object({
  lines: z.array(z.object({
    id: z.string().min(1),
    amount: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  })).max(100),
  stay: z.object({
    nights: z.number().int().min(1).max(365),
    nightlyRate: z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/),
  }).optional(),
  reason: z.string().trim().min(3).max(300),
});

/**
 * Corrige des montants saisis par erreur, y compris après l'arrivée et la facturation.
 * La facture garde son numéro et prend le nouveau total. Si l'encaissé dépasse ce total,
 * la différence sort de la caisse ouverte de la personne qui corrige : un règlement de
 * cette session est diminué, sinon une sortie négative y est inscrite (les caisses déjà
 * clôturées ne sont jamais réécrites).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const scope = await authorizedScope('invoices.create');
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Indiquez un montant valide et le motif de la correction.' }, { status: 400 });
    const { lines, stay, reason } = parsed.data;
    const { id } = await params;

    const result = await db.$transaction((tx) => applyFolioCorrection(tx, scope, { folioId: id, lines, stay, reason }));

    return NextResponse.json({ correction: result });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
