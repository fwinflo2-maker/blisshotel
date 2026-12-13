// Logique pure de l'assistant du Propriétaire : comprendre la question, choisir la
// période, puis rédiger la réponse à partir des chiffres de /api/owner/overview.

import { plain } from './owner-assistant-text';

export type Topic =
  | 'summary' | 'collected' | 'invoiced' | 'expenses' | 'result' | 'debts' | 'cash'
  | 'bonuses' | 'commissions' | 'rooms' | 'restaurant' | 'stock'
  | 'alerts' | 'team' | 'activity' | 'reports' | 'reservations' | 'best';

export type Period = { from: string; to: string; label: string };

type Money = string | number;

/** Sous-ensemble de la réponse de /api/owner/overview utilisé par l'assistant. */
export type OwnerFigures = {
  period: { from: string; to: string };
  finance: {
    invoiced: string; invoiceCount: number; collected: string; paymentCount: number;
    outstanding: string; debtors: number; expenses: string; expenseCount: number;
    expenseBreakdown: { type: string; amount: Money; count: number }[];
    previousInvoiced: string; previousCollected: string; estimatedOperatingResult: string | null;
  };
  commissions: { total: string; count: number; byReceptionist: { name: string; amount: string }[] };
  commissionRecipients?: { beneficiaryName: string; phone: string | null; receptionist: string; amount: string; createdAt: string }[];
  bonuses: { total: string; paid: string };
  bonusBalances: { name: string; balance: string }[];
  rooms: { total: number; occupied: number; available: number; reserved: number; dirty: number; outOfService: number; occupancyRate: number };
  operations: { arrivals: number; departures: number; pendingReservations: number; confirmedReservations: number; cancelledReservations: number; turnover: { checkInsDone: number; checkInsPending: number; checkOutsDone: number; checkOutsPending: number } };
  restaurant: { orderAmount: string; paidAmount: string; served: number; orders: number; salesByServer: { name: string; sales: string; collected: string }[] };
  restaurantStock: { name: string; active: boolean; quantity: string | null; unit: string | null; alertAt: string | null }[];
  cash: { closedSessions: number; variance: string; discrepancies: { amount: string; closedAt: string | null; operator: string }[] };
  debts: { client: string; room: string | null; balance: string }[];
  hotel: { currency: string };
  alerts: { label: string }[];
  staff: { activeAccounts: number; recentAccounts: { name: string; role: string; active: boolean; lastLoginAt: string | null }[] };
  audit: { actor: string; action: string; createdAt: string }[];
  shiftReports: { shiftType: string; endedAt: string; user: { name: string } }[];
  trends: { period: string; invoiced: number; restaurant: number }[];
};

/** Extrait de /api/accounting/overview : qui occupe quelle chambre en ce moment. */
export type RoomBoard = {
  number: string; status: 'OCCUPIED' | 'AVAILABLE' | 'OUT_OF_SERVICE'; occupant: string | null;
  departureDate: string | null; departureToday: boolean; rate?: string; rateMin?: string; rateMax?: string;
}[];

// L'ordre compte : les sujets précis passent avant les sujets généraux.
const topicPatterns: [Topic, RegExp][] = [
  ['alerts', /^(?!.*stock).*(alerte|probleme|surveiller|vigilance|anomalie|urgent)/],
  ['reports', /rapport(s)? de (service|fin)|passation|derniers rapports/],
  ['activity', /journal|activite|qui a fait|operations recentes|s est passe/],
  ['team', /equipe|personnel|employe|connecte|connexion|qui travaille/],
  ['reservations', /reservation|annul/],
  ['best', /meilleur|record|pic\b|plus fort|evolution|tendance/],
  ['commissions', /commission|apporteur/],
  ['bonuses', /bonus|prime/],
  ['stock', /stock|rupture|reapprovision|boisson/],
  ['restaurant', /restaurant|\bbar\b|serveur|serveuse|commande/],
  ['debts', /impaye|dette|\bdoi(t|vent)\b|creance|solde|reste a payer|debiteur|(pas|non) paye/],
  ['collected', /encaiss|recette|rentre|recu|paiement|argent.*(fait|entre|recu)|fait.*argent/],
  ['cash', /\bcaisse|ecart/],
  ['expenses', /depense|charge|sorti|coute/],
  ['result', /resultat|benefice|marge|profit|gagne|rentab/],
  ['invoiced', /factur|chiffre d affaire|\bca\b/],
  ['rooms', /chambre|occupation|occupe|libre|disponib|arrivee|depart/],
  ['summary', /bilan|resume|point|synthese|rapport|situation|compte|comment va|bonjour|salut|chiffres|hotel/],
];

export function detectTopic(question: string): Topic | null {
  const text = plain(question);
  return topicPatterns.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

const monthNames = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const monthLabels = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));

/** Période citée dans la question, relative à `today` (AAAA-MM-JJ, fuseau de l'hôtel). */
export function detectPeriod(question: string, today: string): Period | null {
  const text = plain(question);
  const [year, month, day] = today.split('-').map(Number);
  const m = month - 1;
  const monday = day - ((utc(year, m, day).getUTCDay() + 6) % 7);
  const range = (from: Date, to: Date, label: string): Period => ({ from: iso(from), to: iso(to), label });

  if (/avant[ -]hier/.test(text)) return range(utc(year, m, day - 2), utc(year, m, day - 2), 'avant-hier');
  if (/\bhier\b/.test(text)) return range(utc(year, m, day - 1), utc(year, m, day - 1), 'hier');
  if (/aujourd|ce jour|journee|ce soir|ce matin/.test(text)) return range(utc(year, m, day), utc(year, m, day), 'aujourd’hui');
  const lastDays = text.match(/(\d{1,3}) derniers? jours/);
  if (lastDays && Number(lastDays[1]) > 0) return range(utc(year, m, day - Number(lastDays[1]) + 1), utc(year, m, day), `sur les ${lastDays[1]} derniers jours`);
  if (/semaine (derniere|passee|precedente)/.test(text)) return range(utc(year, m, monday - 7), utc(year, m, monday - 1), 'la semaine dernière');
  if (/semaine/.test(text)) return range(utc(year, m, monday), utc(year, m, day), 'cette semaine');
  if (/mois (dernier|passe|precedent)/.test(text)) return range(utc(year, m - 1, 1), utc(year, m, 0), 'le mois dernier');

  const named = monthNames.findIndex((name) => new RegExp(`\\b${name}\\b`).test(text));
  const explicitYear = text.match(/\b(20\d{2})\b/);
  if (named >= 0) {
    const targetYear = explicitYear ? Number(explicitYear[1]) : named > m ? year - 1 : year;
    return range(utc(targetYear, named, 1), utc(targetYear, named + 1, 0), `en ${monthLabels[named]} ${targetYear}`);
  }
  if (/(annee|an) (derniere|dernier|passee|passe|precedente)/.test(text)) return range(utc(year - 1, 0, 1), utc(year - 1, 11, 31), `en ${year - 1}`);
  if (explicitYear) {
    const target = Number(explicitYear[1]);
    return range(utc(target, 0, 1), utc(target, 11, 31), `en ${target}`);
  }
  if (/mois/.test(text)) return range(utc(year, m, 1), utc(year, m, day), 'ce mois-ci');
  if (/annee|cette an/.test(text)) return range(utc(year, 0, 1), utc(year, m, day), 'cette année');
  return null;
}

export const money = (amount: Money, currency = 'XAF') =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: currency === 'XAF' ? 0 : 2 }).format(Number(amount) || 0);

const shortDate = (value: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(value));

/** Questions qui portent sur une chambre ou un client précis. */
export const asksAboutGuests = (question: string) =>
  /(chambre|\bch\b\.?) ?\d|dans la \d|ou (est|loge|dort)|qui (est|loge|dort|occupe|part)|client(s)? (loge|present)|departs?\b|combien de clients|(prix|tarifs?) .*chambre|chambres?\b.*(libre|disponible)/.test(plain(question));

export function guestAnswer(question: string, board: RoomBoard, currency: string): string | null {
  const text = plain(question);
  const price = (room: RoomBoard[number]) => room.rate
    ? money(room.rate, currency)
    : room.rateMin === room.rateMax ? money(room.rateMin ?? 0, currency) : `${money(room.rateMin ?? 0, currency)} à ${money(room.rateMax ?? 0, currency)}`;
  const describe = (room: RoomBoard[number]) => room.status === 'OCCUPIED'
    ? `Chambre ${room.number} : occupée par ${room.occupant}, départ ${room.departureToday ? 'aujourd’hui' : `le ${shortDate(room.departureDate!)}`}, ${price(room)} la nuit.`
    : `Chambre ${room.number} : ${room.status === 'OUT_OF_SERVICE' ? 'hors service' : 'libre'}, ${price(room)} la nuit.`;

  const number = text.match(/(?:chambre|\bch\b\.?|dans la) ?([a-z]?\d+[a-z]?)\b/)?.[1];
  if (number) {
    const room = board.find((item) => plain(item.number) === number);
    return room ? describe(room) : `Je ne trouve pas de chambre ${number}.`;
  }
  const words = new Set(text.split(/[^a-z0-9]+/).filter((word) => word.length > 2));
  const named = board.filter((room) => room.occupant && plain(room.occupant).split(/[^a-z0-9]+/).some((part) => part.length > 2 && words.has(part)));
  if (named.length) return named.map(describe).join('\n');
  if (/depart|qui part/.test(text)) {
    const leaving = board.filter((room) => room.departureToday);
    return leaving.length ? `Départ(s) prévu(s) aujourd’hui :\n${list(leaving.map((room) => `Chambre ${room.number} : ${room.occupant}`), '')}` : 'Aucun départ prévu aujourd’hui.';
  }
  if (/prix|tarif/.test(text)) return `Tarifs par nuit :\n${list(board.slice(0, 30).map((room) => `Chambre ${room.number} : ${price(room)}`), 'Aucune chambre.')}`;
  if (/libre|disponib/.test(text)) {
    const free = board.filter((room) => room.status === 'AVAILABLE');
    return free.length ? `${free.length} chambre(s) libre(s) :\n${list(free.slice(0, 15).map((room) => `${room.number} : ${price(room)}`), '')}` : 'Aucune chambre libre.';
  }
  if (/qui |ou (est|loge|dort)|client/.test(text)) {
    const occupied = board.filter((room) => room.status === 'OCCUPIED');
    return occupied.length ? `Clients logés en ce moment :\n${list(occupied.map((room) => `Chambre ${room.number} : ${room.occupant}`), '')}` : 'Aucun client logé en ce moment.';
  }
  return null;
}

function trend(current: string, previous: string) {
  const before = Number(previous) || 0;
  if (before <= 0) return '';
  const percent = ((Number(current) - before) / before) * 100;
  const value = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Math.abs(percent));
  return percent === 0 ? ' (stable)' : ` (${percent > 0 ? '+' : '−'}${value} % par rapport à la période précédente)`;
}

const list = (lines: string[], empty: string) => (lines.length ? lines.map((line) => `• ${line}`).join('\n') : empty);
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function answer(topic: Topic, data: OwnerFigures, label: string): string {
  const { finance, rooms, cash } = data;
  const when = capitalize(label);
  const result = finance.estimatedOperatingResult;

  switch (topic) {
    case 'alerts':
      return data.alerts.length ? `À surveiller :\n${list(data.alerts.map((item) => item.label), '')}` : 'Rien à signaler.';
    case 'team':
      return `${data.staff.activeAccounts} compte(s) actif(s). Dernières connexions :\n${list(data.staff.recentAccounts.map((user) => `${user.name} (${user.role}) : ${user.lastLoginAt ? shortDate(user.lastLoginAt) : 'jamais connecté'}${user.active ? '' : ', suspendu'}`), 'Aucun compte.')}`;
    case 'activity':
      return `${when}, dernières opérations :\n${list(data.audit.slice(0, 8).map((event) => `${shortDate(event.createdAt)} · ${event.actor} : ${event.action.replaceAll('_', ' ').toLowerCase()}`), 'Aucune opération journalisée.')}`;
    case 'reports':
      return `${when}, rapports de service :\n${list(data.shiftReports.map((report) => `${shortDate(report.endedAt)} · ${report.user.name} (${report.shiftType === 'DAY' ? 'jour' : 'nuit'})`), 'Aucun rapport.')}\nOuvrez « Rapports de service » pour le détail et le PDF.`;
    case 'reservations': {
      const { operations } = data;
      return `${when} : ${operations.arrivals} arrivée(s) et ${operations.departures} départ(s) prévus.\n• En attente : ${operations.pendingReservations}\n• Confirmées : ${operations.confirmedReservations}\n• Annulées : ${operations.cancelledReservations}`;
    }
    case 'best': {
      const points = data.trends.filter((point) => point.invoiced || point.restaurant);
      if (!points.length) return `${when}, aucune vente enregistrée.`;
      const total = (point: OwnerFigures['trends'][number]) => point.invoiced + point.restaurant;
      const best = points.reduce((top, point) => (total(point) > total(top) ? point : top));
      return `${when}, la meilleure période est ${best.period} : ${money(best.invoiced)} facturés et ${money(best.restaurant)} au bar-restaurant.`;
    }
    case 'summary':
      return [
        `${when}, voici vos comptes :`,
        `• Encaissé : ${money(finance.collected)}${trend(finance.collected, finance.previousCollected)}`,
        `• Facturé : ${money(finance.invoiced)}${trend(finance.invoiced, finance.previousInvoiced)}`,
        `• Dépenses : ${money(finance.expenses)}`,
        `• Résultat estimé : ${result === null ? 'pas encore calculable' : money(result)}`,
        `\nEn ce moment : ${rooms.occupied}/${rooms.total} chambres occupées (${rooms.occupancyRate} %) et ${money(finance.outstanding)} à recouvrer.`,
        ...(cash.discrepancies.length ? [`⚠ ${cash.discrepancies.length} écart(s) de caisse à vérifier.`] : []),
      ].join('\n');
    case 'collected':
      return `${when}, vous avez encaissé ${money(finance.collected)} en ${finance.paymentCount} paiement(s)${trend(finance.collected, finance.previousCollected)}.`;
    case 'invoiced':
      return `${when}, ${money(finance.invoiced)} ont été facturés sur ${finance.invoiceCount} facture(s)${trend(finance.invoiced, finance.previousInvoiced)}.`;
    case 'expenses':
      return `${when}, les dépenses s’élèvent à ${money(finance.expenses)} (${finance.expenseCount} opération(s)) :\n${list(finance.expenseBreakdown.map((row) => `${row.type} : ${money(row.amount)}`), 'Aucune dépense.')}`;
    case 'result':
      return result === null
        ? `${when}, il n’y a ni facture ni dépense : le résultat ne peut pas être estimé.`
        : `${when}, le résultat d’exploitation estimé est de ${money(result)} : ${money(finance.invoiced)} facturés moins ${money(finance.expenses)} de dépenses.\nC’est une estimation, pas un résultat comptable certifié.`;
    case 'debts':
      return finance.debtors
        ? `Il reste ${money(finance.outstanding)} à recouvrer sur ${finance.debtors} folio(s). Les plus gros soldes :\n${list(data.debts.slice(0, 5).map((debt) => `${debt.client}${debt.room ? ` (ch. ${debt.room})` : ''} : ${money(debt.balance)}`), '')}`
        : 'Aucun impayé : tous les folios sont soldés.';
    case 'cash': {
      const head = `${when} : ${cash.closedSessions} caisse(s) clôturée(s), écart total de ${money(cash.variance)}.`;
      if (!cash.discrepancies.length) return `${head}\nAucun écart à signaler.`;
      return `${head}\n${list(cash.discrepancies.slice(0, 5).map((item) => `${item.operator}${item.closedAt ? `, le ${new Intl.DateTimeFormat('fr-FR').format(new Date(item.closedAt))}` : ''} : ${money(item.amount)}`), '')}`;
    }
    case 'bonuses': {
      const due = data.bonusBalances.filter((row) => Number(row.balance) > 0);
      return `${when} : ${money(data.bonuses.total)} de bonus acquis et ${money(data.bonuses.paid)} versés.\nSoldes restant à verser, toutes périodes confondues :\n${list(due.map((row) => `${row.name} : ${money(row.balance)}`), 'Rien à verser.')}`;
    }
    case 'commissions':
    {
      const head = `${when} : ${money(data.commissions.total)} de commissions de réservation (${data.commissions.count}).\n${list(data.commissions.byReceptionist.map((row) => `${row.name} : ${money(row.amount)}`), 'Aucune commission.')}`;
      const entries = data.commissionRecipients ?? [];
      if (!entries.length) return head;
      const lines = entries.slice(0, 30).map((row) => `${shortDate(row.createdAt)} · ${row.beneficiaryName}${row.phone ? ` (${row.phone})` : ''} : ${money(row.amount)}, par ${row.receptionist}`);
      const more = entries.length > 30 ? `\n… et ${entries.length - 30} autre(s), dans « Vue d’ensemble » > « Équipe ».` : '';
      return `${head}\n\nDétail :\n${list(lines, '')}${more}`;
    }
    case 'rooms': {
      const { turnover } = data.operations;
      return `En ce moment : ${rooms.occupied}/${rooms.total} chambres occupées (${rooms.occupancyRate} %).\n• Libres : ${rooms.available}\n• Réservées : ${rooms.reserved}\n• À nettoyer : ${rooms.dirty}\n• Hors service : ${rooms.outOfService}\nAujourd’hui : ${turnover.checkInsDone} arrivée(s) faite(s), ${turnover.checkInsPending} attendue(s) ; ${turnover.checkOutsDone} départ(s) fait(s), ${turnover.checkOutsPending} attendu(s).`;
    }
    case 'restaurant': {
      const { restaurant } = data;
      return `${when}, au bar-restaurant : ${money(restaurant.orderAmount)} de ventes servies et ${money(restaurant.paidAmount)} payés (${restaurant.served} servie(s) sur ${restaurant.orders} commande(s)).\n${list(restaurant.salesByServer.map((row) => `${row.name} : ${money(row.sales)} vendus, ${money(row.collected)} encaissés`), 'Aucune vente par serveur.')}`;
    }
    case 'stock': {
      const low = data.restaurantStock.filter((item) => item.active && item.quantity !== null && item.alertAt !== null && Number(item.quantity) <= Number(item.alertAt));
      return low.length
        ? `${low.length} article(s) sous le seuil d’alerte :\n${list(low.slice(0, 10).map((item) => `${item.name} : ${Number(item.quantity)} ${item.unit ?? ''}`.trim()), '')}`
        : 'Aucun article n’est sous son seuil d’alerte.';
    }
  }
}
