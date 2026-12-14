import { db } from '@/server/db';
import { hotelDateKey } from '@/server/reception';

/** Premier jour de saisie des commerciales : avant, « aucune » ne voudrait rien dire. */
const SALES_AGENT_START = new Date('2026-12-14T00:00:00+01:00');
const MAX_DAYS = 366;

const salesAgentSelect = {
  reference: true,
  createdBy: true,
  createdAt: true,
  salesAgentName: true,
  salesAgentPhone: true,
  client: { select: { name: true } },
  room: { select: { number: true } },
} as const;

async function broughtClients(from: Date, to: Date) {
  const reservations = await db.reservation.findMany({
    where: { salesAgentName: { not: null }, status: { not: 'CANCELLED' }, createdAt: { gte: from, lte: to } },
    orderBy: { createdAt: 'asc' },
    select: salesAgentSelect,
  });
  return reservations.map((reservation) => ({
    createdBy: reservation.createdBy,
    createdAt: reservation.createdAt,
    agentName: reservation.salesAgentName!,
    agentPhone: reservation.salesAgentPhone ?? '',
    client: reservation.client.name,
    room: reservation.room?.number ?? null,
    reference: reservation.reference,
  }));
}

/**
 * Ajoute aux rapports de réception les clients amenés par des commerciales pendant le service.
 * Calculé à la lecture : une commerciale ajoutée après la clôture apparaît aussi.
 */
export async function attachSalesAgents<T extends { userId: string; startedAt: string; endedAt: string; summary: unknown }>(reports: T[]) {
  const reception = reports.filter((report) => (report.summary as { department?: string }).department !== 'BAR_RESTAURANT');
  if (!reception.length) return reports;
  const rows = await broughtClients(
    new Date(Math.min(...reception.map((report) => Date.parse(report.startedAt)))),
    new Date(Math.max(...reception.map((report) => Date.parse(report.endedAt)))),
  );
  return reports.map((report) => {
    if (!reception.includes(report)) return report;
    const entries = rows
      .filter((row) => row.createdBy === report.userId && row.createdAt >= new Date(report.startedAt) && row.createdAt <= new Date(report.endedAt))
      .map(({ agentName, agentPhone, client, room, reference }) => ({ agentName, agentPhone, client, room, reference }));
    if (!entries.length && new Date(report.endedAt) < SALES_AGENT_START) return report;
    return { ...report, summary: { ...(report.summary as object), salesAgents: entries } };
  });
}

/** Un élément par jour de la période (le plus récent d'abord), même quand aucune commerciale n'a rien apporté. */
export async function salesAgentDays(fromKey: string, toKey: string, timezone: string) {
  const today = hotelDateKey(new Date(), timezone);
  const last = toKey < today ? toKey : today;
  const lastNoon = new Date(`${last}T12:00:00Z`).getTime();
  const rows = await broughtClients(new Date(lastNoon - (MAX_DAYS + 1) * 86_400_000), new Date(lastNoon + 2 * 86_400_000));
  const startKey = hotelDateKey(SALES_AGENT_START, timezone);
  const days: { date: string; entries: { agentName: string; agentPhone: string; client: string; room: string | null; reference: string }[] }[] = [];
  for (let offset = 0; offset < MAX_DAYS; offset += 1) {
    const date = new Date(lastNoon - offset * 86_400_000).toISOString().slice(0, 10);
    if (date < fromKey) break;
    const entries = rows
      .filter((row) => hotelDateKey(row.createdAt, timezone) === date)
      .map(({ agentName, agentPhone, client, room, reference }) => ({ agentName, agentPhone, client, room, reference }));
    if (entries.length || date >= startKey) days.push({ date, entries });
  }
  return days;
}
