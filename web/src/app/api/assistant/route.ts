import { NextResponse } from 'next/server';
import { requireSession } from '@/server/auth';
import { AppError } from '@/server/policy';
import { askAssistant, type AssistantMessage } from '@/server/assistant';

export const instant = false;

// Limite simple : 30 questions par minute et par utilisateur (mémoire du processus).
const hits = new Map<string, number[]>();
function allowed(userId: string) {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((time) => now - time < 60_000);
  const accept = recent.length < 30;
  hits.set(userId, accept ? [...recent, now] : recent);
  return accept;
}

export async function POST(request: Request) {
  try {
    const { user } = await requireSession();
    if (!user.platformAdmin && user.role?.code !== 'OWNER') throw new AppError(403, 'Assistant réservé au Propriétaire ou au Super Administrateur.');
    if (request.headers.get('sec-fetch-site') === 'cross-site') throw new AppError(403, 'Requête refusée.');
    if (!allowed(user.id)) throw new AppError(429, 'Trop de questions d’affilée : patientez une minute.');
    const body = await request.json().catch(() => null) as { messages?: AssistantMessage[]; web?: boolean } | null;
    const history = (Array.isArray(body?.messages) ? body.messages : [])
      .filter((message) => (message?.role === 'user' || message?.role === 'assistant') && typeof message.content === 'string' && message.content.trim())
      .slice(-12)
      .map((message) => ({ role: message.role, content: message.content.slice(0, message.role === 'user' ? 300 : 4000) }));
    if (history.at(-1)?.role !== 'user') throw new AppError(400, 'Question vide.');
    return NextResponse.json({ reply: await askAssistant(history, user, body?.web === true) });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('assistant', error);
    return NextResponse.json({ error: 'Je n’arrive pas à répondre pour le moment. Réessayez.' }, { status: 500 });
  }
}
