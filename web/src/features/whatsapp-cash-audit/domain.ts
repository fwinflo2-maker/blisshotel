/**
 * Analyse des rapports de caisse WhatsApp — BLISS HOTEL
 *
 * Module pur et GÉNÉRIQUE (aucune dépendance, aucun accès base de données), valable pour tout export
 * WhatsApp du groupe de caisse, quelle que soit la période, le téléphone (Android / iPhone) ou les caissiers :
 *   parseWhatsAppExport(texte, options)        -> rapports de caisse structurés + lignes non reconnues
 *   mergeReports(...listes)                    -> fusion de plusieurs exports, sans doublon de service
 *   analyzeCashReports(rapports, { from, to }) -> audit d'une période ; les rapports antérieurs servent
 *                                                 à connaître les séjours déjà ouverts au début de la période
 *
 * Règle métier : une chambre est OCCUPÉE après un check-in et LIBRE après un check-out.
 *   - deux check-in de suite sans check-out  -> « double arrivée »
 *   - deux check-out de suite sans check-in  -> « double départ »
 * Un paiement tardif n'est PAS un écart. Les siestes sont exclues du cycle.
 * Les résultats sont des pistes d'audit, pas des fraudes prouvées.
 */

export type ShiftKind = 'JOUR' | 'NUIT';

export interface Expense {
  amount: number;
  label: string;
  roomRefs: string[];
  category?: 'BOSS' | 'COMMISSION' | 'BONUS';
  beneficiary?: string;          // bonus : caissier nommé dans le libellé (reconnu parmi les caissiers des rapports)
}

export interface ParseOptions {
  /** Liste des chambres de l'hôtel (ex. depuis la table Room). Une chambre hors liste est signalée. */
  rooms?: string[];
  /** Ordre des dates de l'export. Par défaut : détection automatique, sinon jour/mois/année. */
  dateOrder?: 'DMY' | 'MDY';
  /** Alias de caissiers : { 'exauce': 'Exaucé', '+242 06 967 4962': 'Exaucé' } (clés insensibles à la casse). */
  cashierAliases?: Record<string, string>;
}

export interface UnparsedLine { section: string; line: string; reason: string }

export interface CashReport {
  id: string;                    // clé stable du service : aaaa-mm-jj-J|N-caissier (identique d'un export à l'autre)
  seq: number;                   // rang chronologique dans la liste analysée (1, 2, 3…)
  postedAt: string;              // horodatage du message WhatsApp (ISO local, sans fuseau)
  author: string;                // auteur WhatsApp
  reportDate: string;            // date réelle du service retenue (ISO)
  writtenDate?: string;          // date écrite dans « Rapport du jj/mm/aaaa », si différente
  serviceLabel: string;          // texte brut du champ Service
  shift: ShiftKind;
  shiftStart: string;            // début réel du service (ISO local)
  cashier: string;
  checkIns: { room: string; price: number | null; note: string }[];
  siestas: { room: string; price: number | null; note: string }[];
  checkOuts: string[];
  payments: { room: string; amount: number }[];
  declaredRevenue: number | null;
  expenses: Expense[];
  declaredDeposit: number | null;
  occupancy: number | null;
  unparsedLines: UnparsedLine[];  // lignes que le parseur n'a pas comprises : à faire relire
  rawText: string;
}

export type AnomalyCode =
  | 'DOUBLE_ARRIVEE'
  | 'DOUBLE_DEPART'
  | 'ARRIVEE_SANS_PRIX'
  | 'PAIEMENT_SANS_SEJOUR'
  | 'RECETTE_DIFFERENTE_DES_PAIEMENTS'
  | 'VERSEMENT_INCOHERENT'
  | 'SORTIE_BOSS_A_CONFIRMER'
  | 'CHAMBRE_SANS_DEPART_EN_FIN_DE_PERIODE'
  | 'DATE_DE_RAPPORT_CORRIGEE'
  | 'LIGNE_NON_RECONNUE'
  | 'CHAMBRE_INCONNUE';

export interface Anomaly {
  code: AnomalyCode;
  severity: 'haute' | 'moyenne' | 'info';
  room?: string;
  reportId: string;
  previousReportId?: string;
  cashier: string;
  previousCashier?: string;
  date: string;
  previousDate?: string;
  amount?: number;
  message: string;
}

/**
 * Séjour (vente de chambre). Règle stricte de l'hôtel :
 *  - un check-in ouvre un séjour ; le client y reste jusqu'au check-out ;
 *  - un second check-in sans check-out ouvre un NOUVEAU séjour : le précédent est arrêté à cette date
 *    (status 'SANS_CHECKOUT'), ses nuits sont dues jusqu'au nouveau check-in ;
 *  - un paiement appartient au séjour en cours au moment où il est encaissé (paiement tardif admis) ;
 *  - un paiement hors de tout séjour -> anomalie PAIEMENT_SANS_SEJOUR.
 */
/**
 * Séjour caché : deux check-out de suite sans check-in. Un client a occupé la chambre entre les deux
 * sans que son arrivée soit déclarée. Valorisé au dernier prix connu de la chambre (sinon au prix suivant),
 * entre 1 nuit et toutes les nuits entre les deux check-out, moins les paiements de la chambre dans l'intervalle.
 */
export interface HiddenStay {
  room: string;
  firstCheckoutReport: string;
  firstCheckoutDate: string;
  firstCashier: string;
  secondCheckoutReport: string;
  secondCheckoutDate: string;
  secondCashier: string;
  referencePrice: number | null;
  nightsMin: number;
  nightsMax: number;
  paid: number;
  balanceMin: number | null;
  balanceMax: number | null;
}

export interface Stay {
  room: string;
  checkInReport: string;
  checkInDate: string;            // jj/mm jour|nuit
  cashier: string;
  price: number | null;
  endReport: string | null;
  endDate: string | null;
  status: 'CHECKOUT' | 'SANS_CHECKOUT' | 'EN_COURS';
  nights: number;                 // jours calendaires entre check-in et fin (min 1)
  due: number | null;             // prix × nuits (null si prix absent)
  paid: number;
  balance: number | null;         // due − paid ; > 0 = reste à payer, < 0 = payé d'avance
}

export interface CashAuditResult {
  period: { from: string; to: string };
  reports: CashReport[];
  anomalies: Anomaly[];
  openRooms: string[];
  stays: Stay[];
  hiddenStays: HiddenStay[];
  totals: {
    reports: number;
    doubleArrivals: number;
    doubleDepartures: number;
    declaredRevenue: number;
    expenses: number;
    bossWithdrawals: number;       // dépenses « (…) » = sorties pour le boss
    commissions: number;
    bonuses: number;
    declaredDeposits: number;
    stays: number;
    staysWithoutCheckout: number;
    staysInProgress: number;
    due: number;
    paid: number;
    balanceCheckout: number;       // reste à payer sur séjours clos par un check-out
    balanceWithoutCheckout: number;// reste à payer sur séjours remplacés sans check-out
    balanceInProgress: number;     // à encaisser auprès des clients encore en chambre
    paidInAdvance: number;
    hiddenStays: number;
    hiddenBalanceMin: number;      // séjours cachés (doubles check-out), fourchette basse
    hiddenBalanceMax: number;
    byCashier: Record<string, { doubleArrivals: number; doubleDepartures: number }>;
  };
}

/* ----------------------------------------------------------------------------
 * 1. PARSING
 * ------------------------------------------------------------------------- */

// Formats d'export WhatsApp acceptés :
//   Android : « 03/12/2026, 19:42 - Auteur: texte »   « 03/12/26 19:42 - Auteur: texte »   « 12/3/26, 7:42 PM - Auteur: texte »
//   iPhone  : « [03/12/2026 19:42:15] Auteur: texte »  « [03/12/2026, 19:42:15] Auteur: texte »
const MESSAGE_START = /^\[?(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4}),?\s+(\d{1,2})[:h.](\d{2})(?::\d{2})?(?:\s*([AaPp])\.?\s?[Mm]\.?)?\]?\s*(?:-\s*)?([^:]{1,80}?):\s?(.*)$/;
const REPORT_TITLE = /rapport(?:\s+de\s+caisse)?\s+du\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,5})/i;
const ROOM = /(?:^|[^\d])(?:ch(?:ambre)?\.?\s*)?([1-9]\d{2})(?!\d)/i;
const ROOM_ALL = /(?:ch(?:ambre)?\.?\s*)?(?<![\d.])([1-9]\d{2})(?![\d.]|\s*\d{3})/gi;
// 30.000 · 30 000 · 30000 · 125.000Fcfa · -20.000
const AMOUNT = /(\d{1,3}(?:[.\s\u202f\u00a0]\d{3})+|\d{4,})/;

type Section = 'checkin' | 'sieste' | 'checkout' | 'paiement' | 'recette' | 'depense' | 'versement' | 'taux' | 'autre';

const SECTION_HEADERS: [RegExp, Section][] = [
  [/^check[\s-]*in\b/i, 'checkin'],
  [/^check[\s-]*out\b/i, 'checkout'],
  [/^sieste/i, 'sieste'],
  [/^paiements?\b/i, 'paiement'],
  [/^recettes?\b/i, 'recette'],
  [/^d[ée]penses?\b/i, 'depense'],
  [/^v[eê]rsements?\b|^v[eê]tements?\b/i, 'versement'],
  [/^taux/i, 'taux'],
  [/^(nombre de petits?|nb\b|n\.b|service|caissi)/i, 'autre'],
];

export const toAmount = (text: string): number | null => {
  const m = text.match(AMOUNT);
  if (!m) return null;
  return Number(m[1].replace(/[.\s\u202f\u00a0]/g, ''));
};

const pad = (n: number | string) => String(n).padStart(2, '0');

interface RawMessage { at: string; author: string; text: string }

const fullYear = (y: string) => (y.length === 2 ? `20${y}` : y.slice(0, 4));

/** Détecte l'ordre jour/mois : si un premier nombre dépasse 12 c'est JMA, si un second dépasse 12 c'est MJA. */
export function detectDateOrder(exportText: string): 'DMY' | 'MDY' {
  let dmy = 0, mdy = 0;
  for (const line of exportText.split('\n').slice(0, 5000)) {
    const m = line.replace(/[\u200e\u200f]/g, '').match(MESSAGE_START);
    if (!m) continue;
    if (Number(m[1]) > 12) dmy++;
    if (Number(m[2]) > 12) mdy++;
  }
  return mdy > dmy ? 'MDY' : 'DMY';
}

export function splitMessages(exportText: string, dateOrder: 'DMY' | 'MDY' = detectDateOrder(exportText)): RawMessage[] {
  const out: RawMessage[] = [];
  for (const rawLine of exportText.replace(/\r/g, '').split('\n')) {
    const line = rawLine.replace(/[\u200e\u200f\u2068\u2069\u202a\u202c]/g, '');
    const m = line.match(MESSAGE_START);
    if (m) {
      const [, a1, a2, y, hRaw, mi, ampm, author, text] = m;
      const [d, mo] = dateOrder === 'DMY' ? [a1, a2] : [a2, a1];
      let h = Number(hRaw);
      if (ampm) { const pm = /p/i.test(ampm); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
      out.push({ at: `${fullYear(y)}-${pad(mo)}-${pad(d)}T${pad(h)}:${mi}`, author: author.trim(), text });
    } else if (out.length) {
      out[out.length - 1].text += `\n${line}`;
    }
  }
  return out;
}

function parseShift(serviceLabel: string): ShiftKind {
  // « 08h-17h », « 08h à 18h » -> jour ; « 18h-08h », « 18-8h » -> nuit
  const first = serviceLabel.match(/(\d{1,2})/);
  const start = first ? Number(first[1]) : 8;
  return start >= 15 || start < 5 ? 'NUIT' : 'JOUR';
}

function roomsIn(text: string): string[] {
  const rooms: string[] = [];
  for (const m of text.matchAll(ROOM_ALL)) rooms.push(m[1]);
  return rooms;
}

function parseRoomLine(line: string): { room: string; price: number | null; note: string } | null {
  const roomMatch = line.match(ROOM);
  if (!roomMatch) return null;
  const room = roomMatch[1];
  const rest = line.slice((roomMatch.index ?? 0) + roomMatch[0].length);
  const price = toAmount(rest);
  const note = rest.replace(AMOUNT, '').replace(/^[\s:aà=-]+/i, '').replace(/[()]/g, ' ').trim();
  return { room, price, note };
}

export function parseReport(msg: RawMessage, options: ParseOptions = {}): CashReport | null {
  const title = msg.text.match(REPORT_TITLE);
  if (!title) return null;
  const [, d, mo, yRaw] = title;
  // « 20256 » (faute de frappe) ou année absurde -> année de publication ; « 26 » -> 2026
  const year = fullYear(yRaw);
  const postedYear = msg.at.slice(0, 4);
  // dans un rapport, la date est toujours écrite jour/mois (usage local)
  const reportDate = `${year === postedYear ? year : postedYear}-${pad(mo)}-${pad(d)}`;
  const known = options.rooms ? new Set(options.rooms.map(String)) : null;

  const report: CashReport = {
    id: '', seq: 0, postedAt: msg.at, author: msg.author, reportDate,
    serviceLabel: '', shift: 'JOUR', shiftStart: '', cashier: msg.author,
    checkIns: [], siestas: [], checkOuts: [], payments: [],
    declaredRevenue: null, expenses: [], declaredDeposit: null, occupancy: null,
    unparsedLines: [], rawText: msg.text,
  };
  const unparsed = (line: string, reason: string) => report.unparsedLines.push({ section, line, reason });
  const checkRoom = (room: string, line: string) => {
    if (known && !known.has(room)) { unparsed(line, `chambre ${room} absente de la liste des chambres`); return false; }
    return true;
  };

  let section: Section = 'autre';
  for (const rawLine of msg.text.split('\n').slice(1)) {
    const line = rawLine.trim();
    if (!line) continue;

    const header = SECTION_HEADERS.find(([re]) => re.test(line));
    let body = line;
    if (header) {
      section = header[1];
      // contenu sur la même ligne que le titre : après « : » s'il existe, sinon après le mot-clé
      const colon = line.indexOf(':');
      body = (colon >= 0 ? line.slice(colon + 1) : line.replace(header[0], '')).trim();
      if (/^service/i.test(line)) report.serviceLabel = body;
      if (/^caissi/i.test(line)) report.cashier = body.replace(/\s+/g, ' ').trim() || msg.author;
      if (!body || body === '/' ) continue;
    }

    switch (section) {
      case 'checkin':
      case 'sieste': {
        const entry = parseRoomLine(body);
        if (!entry) { if (!/^[\s/.-]*$/.test(body)) unparsed(line, 'aucun numéro de chambre trouvé'); break; }
        if (checkRoom(entry.room, line)) (section === 'checkin' ? report.checkIns : report.siestas).push(entry);
        break;
      }
      case 'checkout': {
        const rooms = roomsIn(body);
        if (!rooms.length && !/^[\s/.-]*$/.test(body)) unparsed(line, 'aucun numéro de chambre trouvé');
        report.checkOuts.push(...rooms.filter((r) => checkRoom(r, line)));
        break;
      }
      case 'paiement': {
        const entry = parseRoomLine(body);
        if (entry && entry.price !== null) { if (checkRoom(entry.room, line)) report.payments.push({ room: entry.room, amount: entry.price }); }
        else if (!/^[\s/.-]*$/.test(body)) unparsed(line, entry ? 'paiement sans montant' : 'aucun numéro de chambre trouvé');
        break;
      }
      case 'recette':
        report.declaredRevenue ??= toAmount(body);
        break;
      case 'versement':
        report.declaredDeposit ??= toAmount(body);
        break;
      case 'depense': {
        const amount = toAmount(body);
        if (amount === null && !/^[\s/.-]*$/.test(body)) unparsed(line, 'dépense sans montant');
        if (amount !== null) {
          const label = body.replace(/^-?\s*/, '').replace(AMOUNT, '').replace(/^\s*f?cfa/i, '').trim();
          report.expenses.push({ amount, label, roomRefs: roomsIn(label) });
        }
        break;
      }
      case 'taux': {
        const m = body.match(/(\d{1,2})/);
        if (m && report.occupancy === null) report.occupancy = Number(m[1]);
        break;
      }
    }
  }

  report.shift = parseShift(report.serviceLabel);
  // Un service de JOUR est publié le soir même. Publié l'après-midi/soir d'un jour postérieur
  // à la date écrite, c'est la date écrite qui est fausse : on retient la date de publication.
  const postedDate = msg.at.slice(0, 10);
  const postedHour = Number(msg.at.slice(11, 13));
  report.writtenDate = reportDate;
  if (report.shift === 'JOUR' && postedDate > reportDate && postedHour >= 15) report.reportDate = postedDate;
  report.shiftStart = `${report.reportDate}T${report.shift === 'JOUR' ? '08:00' : '18:00'}`;
  report.cashier = canonicalCashier(report.cashier, options.cashierAliases);
  report.author = canonicalCashier(report.author, options.cashierAliases);
  report.id = `${report.reportDate}-${report.shift === 'JOUR' ? 'J' : 'N'}-${slug(report.cashier)}`;
  return report;
}

const slug = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function canonicalCashier(name: string, aliases?: Record<string, string>): string {
  const n = name.replace(/\s+/g, ' ').trim();
  if (aliases) {
    const hit = Object.entries(aliases).find(([k]) => slug(k) === slug(n) || k.replace(/\s/g, '') === n.replace(/\s/g, ''));
    if (hit) return hit[1];
  }
  return normaliseName(n);
}

const normaliseName = (name: string) =>
  name.trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export function parseWhatsAppExport(exportText: string, options: ParseOptions = {}): CashReport[] {
  const order = options.dateOrder ?? detectDateOrder(exportText);
  const reports = splitMessages(exportText, order)
    .map((m) => parseReport(m, options))
    .filter((r): r is CashReport => r !== null);
  return mergeReports(reports);
}

/**
 * Fusionne des rapports issus d'un ou plusieurs exports (périodes qui se chevauchent, réimport du même
 * fichier…). Un service = clé `id` (date + jour/nuit + caissier) ; s'il est publié plusieurs fois,
 * la version publiée en dernier est retenue. Le résultat est trié dans l'ordre réel des services.
 */
export function mergeReports(...lists: CashReport[][]): CashReport[] {
  const unique = new Map<string, CashReport>();
  for (const r of lists.flat()) {
    const prev = unique.get(r.id);
    if (!prev || r.postedAt >= prev.postedAt) unique.set(r.id, r);
  }
  return [...unique.values()]
    // ordre réel des services, pas ordre de publication (les rapports de nuit sont postés le lendemain)
    .sort((a, b) => a.shiftStart.localeCompare(b.shiftStart) || a.postedAt.localeCompare(b.postedAt))
    .map((r, i) => ({ ...r, seq: i + 1 }));
}

/* ----------------------------------------------------------------------------
 * 2. ANALYSE
 * ------------------------------------------------------------------------- */

const label = (r: CashReport) => `${r.reportDate.slice(8, 10)}/${r.reportDate.slice(5, 7)} ${r.shift === 'JOUR' ? 'jour' : 'nuit'}`;

interface RoomState {
  status: 'OCCUPEE' | 'LIBRE' | null;
  lastReport: CashReport | null;
  stay: { report: CashReport; price: number | null; paid: number } | null;
  freePaid: { report: CashReport; amount: number }[]; // paiements reçus alors que la chambre est libre
}

function analyzeAll(reports: CashReport[]): CashAuditResult {
  const anomalies: Anomaly[] = [];
  const stays: Stay[] = [];
  const hidden: (Omit<HiddenStay, 'referencePrice' | 'balanceMin' | 'balanceMax'> & { idx: number })[] = [];
  const priceHistory = new Map<string, { idx: number; price: number }[]>();
  reports.forEach((r, idx) => r.checkIns.forEach((c) => {
    if (c.price !== null) priceHistory.set(c.room, [...(priceHistory.get(c.room) ?? []), { idx, price: c.price }]);
  }));
  const flushFreePaid = (room: string, st: RoomState) => {
    for (const fp of st.freePaid) {
      anomalies.push({ code: 'PAIEMENT_SANS_SEJOUR', severity: 'info', room, reportId: fp.report.id, cashier: fp.report.cashier, date: label(fp.report), amount: fp.amount,
        message: `Paiement de ${fmt(fp.amount)} pour la ${room} alors qu'aucun séjour n'est ouvert.` });
    }
    st.freePaid = [];
  };
  const rooms = new Map<string, RoomState>();
  const state = (room: string) => {
    if (!rooms.has(room)) rooms.set(room, { status: null, lastReport: null, stay: null, freePaid: [] });
    return rooms.get(room)!;
  };
  const byCashier: CashAuditResult['totals']['byCashier'] = {};
  const bump = (c: string, k: 'doubleArrivals' | 'doubleDepartures') => {
    byCashier[c] ??= { doubleArrivals: 0, doubleDepartures: 0 };
    byCashier[c][k] += 1;
  };

  const dayNum = (r: CashReport) => Date.parse(`${r.reportDate}T00:00:00Z`) / 86_400_000;
  const closeStay = (room: string, st: RoomState, end: CashReport | null, status: Stay['status'], endDay: number) => {
    const cur = st.stay;
    if (!cur) return;
    const nights = Math.max(1, Math.round(endDay - dayNum(cur.report)));
    const due = cur.price === null ? null : cur.price * nights;
    stays.push({
      room, checkInReport: cur.report.id, checkInDate: label(cur.report), cashier: cur.report.cashier, price: cur.price,
      endReport: end?.id ?? null, endDate: end ? label(end) : null, status, nights, due, paid: cur.paid,
      balance: due === null ? null : due - cur.paid,
    });
    st.stay = null;
  };

  const cashierNames = [...new Set(reports.map((r) => r.cashier))];
  reports.forEach((r, reportIdx) => {
    for (const u of r.unparsedLines ?? []) {
      const room = u.reason.startsWith('chambre');
      anomalies.push({ code: room ? 'CHAMBRE_INCONNUE' : 'LIGNE_NON_RECONNUE', severity: 'moyenne', reportId: r.id, cashier: r.cashier, date: label(r),
        message: `Ligne « ${u.line} » (${u.section}) : ${u.reason}. À relire : elle n'est pas comptée.` });
    }
    if (r.writtenDate && r.writtenDate !== r.reportDate) {
      anomalies.push({ code: 'DATE_DE_RAPPORT_CORRIGEE', severity: 'info', reportId: r.id, cashier: r.cashier, date: label(r),
        message: `Rapport intitulé du ${r.writtenDate.split('-').reverse().join('/')} mais publié le ${r.postedAt.slice(0, 10).split('-').reverse().join('/')} : rattaché au service du ${label(r)}.` });
    }
    // --- contrôles arithmétiques du rapport
    const paymentsSum = r.payments.reduce((s, p) => s + p.amount, 0);
    const expensesSum = r.expenses.reduce((s, e) => s + e.amount, 0);
    if (r.declaredRevenue !== null && paymentsSum !== r.declaredRevenue) {
      anomalies.push({ code: 'RECETTE_DIFFERENTE_DES_PAIEMENTS', severity: 'haute', reportId: r.id, cashier: r.cashier, date: label(r),
        amount: r.declaredRevenue - paymentsSum,
        message: `Recette déclarée ${fmt(r.declaredRevenue)} ≠ somme des paiements ${fmt(paymentsSum)}.` });
    }
    if (r.declaredRevenue !== null && r.declaredDeposit !== null && r.declaredRevenue - expensesSum !== r.declaredDeposit) {
      anomalies.push({ code: 'VERSEMENT_INCOHERENT', severity: 'haute', reportId: r.id, cashier: r.cashier, date: label(r),
        amount: r.declaredRevenue - expensesSum - r.declaredDeposit,
        message: `Recette − dépenses = ${fmt(r.declaredRevenue - expensesSum)}, versement déclaré ${fmt(r.declaredDeposit)}.` });
    }
    for (const e of r.expenses) {
      if (/commission/i.test(e.label)) e.category = 'COMMISSION';
      else if (/bonus|prime/i.test(e.label)) {
        e.category = 'BONUS';
        e.beneficiary = cashierNames.find((c) => slug(e.label).includes(slug(c))) ?? undefined;
      }
      if (e.label.replace(/[()….\s]/g, '').length <= 1) {
        // Convention de l'hôtel : une dépense inscrite « (…) » est une sortie pour le compte du boss.
        e.category = 'BOSS';
        anomalies.push({ code: 'SORTIE_BOSS_A_CONFIRMER', severity: 'info', reportId: r.id, cashier: r.cashier, date: label(r),
          amount: e.amount, message: `Sortie pour le boss de ${fmt(e.amount)} (« (…) »), à faire confirmer par le propriétaire.` });
      }
    }

    // --- cycle des chambres : départs d'abord (ancien client), puis arrivées (nouveau client)
    const payByRoom = new Map<string, number>();
    for (const p of r.payments) payByRoom.set(p.room, (payByRoom.get(p.room) ?? 0) + p.amount);

    for (const room of new Set(r.checkOuts)) {
      const st = state(room);
      if (st.status === 'LIBRE' && st.lastReport) {
        anomalies.push({ code: 'DOUBLE_DEPART', severity: 'haute', room, reportId: r.id, previousReportId: st.lastReport.id,
          cashier: r.cashier, previousCashier: st.lastReport.cashier, date: label(r), previousDate: label(st.lastReport),
          message: `Chambre ${room} déclarée partie le ${label(st.lastReport)} puis de nouveau le ${label(r)} sans arrivée entre les deux.` });
        bump(r.cashier, 'doubleDepartures');
        // séjour caché entre les deux check-out ; le paiement de ce rapport lui revient s'il n'y a pas de check-in de la chambre
        const here = r.checkIns.some((c) => c.room === room) ? 0 : (payByRoom.get(room) ?? 0);
        if (here) payByRoom.delete(room);
        hidden.push({ room, idx: reportIdx,
          firstCheckoutReport: st.lastReport.id, firstCheckoutDate: label(st.lastReport), firstCashier: st.lastReport.cashier,
          secondCheckoutReport: r.id, secondCheckoutDate: label(r), secondCashier: r.cashier,
          nightsMin: 1, nightsMax: Math.max(1, Math.round(dayNum(r) - dayNum(st.lastReport))),
          paid: st.freePaid.reduce((a, x) => a + x.amount, 0) + here });
        st.freePaid = [];
      }
      if (st.stay && !r.checkIns.some((c) => c.room === room)) {
        st.stay.paid += payByRoom.get(room) ?? 0; // paiement au départ = séjour qui se termine
        payByRoom.delete(room);
      }
      closeStay(room, st, r, 'CHECKOUT', dayNum(r));
      st.status = 'LIBRE'; st.lastReport = r;
    }

    for (const ci of r.checkIns) {
      const st = state(ci.room);
      if (ci.price === null) {
        anomalies.push({ code: 'ARRIVEE_SANS_PRIX', severity: 'moyenne', room: ci.room, reportId: r.id, cashier: r.cashier, date: label(r),
          message: `Arrivée en ${ci.room} sans prix${ci.note ? ` (${ci.note})` : ''}.` });
      }
      if (st.status === 'OCCUPEE' && st.lastReport) {
        anomalies.push({ code: 'DOUBLE_ARRIVEE', severity: 'haute', room: ci.room, reportId: r.id, previousReportId: st.lastReport.id,
          cashier: r.cashier, previousCashier: st.lastReport.cashier, date: label(r), previousDate: label(st.lastReport),
          message: `Chambre ${ci.room} : arrivée le ${label(st.lastReport)} puis nouvelle arrivée le ${label(r)} sans départ déclaré.` });
        bump(r.cashier, 'doubleArrivals');
        // règle stricte : second check-in = nouveau séjour ; le précédent s'arrête ici, sans check-out
        closeStay(ci.room, st, r, 'SANS_CHECKOUT', dayNum(r));
      }
      flushFreePaid(ci.room, st);
      st.stay = { report: r, price: ci.price, paid: 0 };
      st.stay.paid += payByRoom.get(ci.room) ?? 0;
      payByRoom.delete(ci.room);
      st.status = 'OCCUPEE'; st.lastReport = r;
    }

    // paiements restants : séjour en cours ou paiement sans séjour visible
    for (const [room, amount] of payByRoom) {
      const st = state(room);
      if (st.stay) st.stay.paid += amount;
      else if (st.status === 'LIBRE' && !r.siestas.some((s) => s.room === room)) st.freePaid.push({ report: r, amount });
      else if (!r.siestas.some((s) => s.room === room)) {
        anomalies.push({ code: 'PAIEMENT_SANS_SEJOUR', severity: 'info', room, reportId: r.id, cashier: r.cashier, date: label(r), amount,
          message: `Paiement de ${fmt(amount)} pour la ${room} sans arrivée visible (séjour antérieur à la période ?).` });
      }
    }
  });

  // --- fin de période
  const last = reports[reports.length - 1];
  const endDay = last ? dayNum(last) + 1 : 0; // séjours en cours comptés jusqu'à la nuit du dernier rapport incluse
  const openRooms: string[] = [];
  for (const [room, st] of [...rooms].sort()) {
    if (st.status === 'OCCUPEE') {
      openRooms.push(room);
      anomalies.push({ code: 'CHAMBRE_SANS_DEPART_EN_FIN_DE_PERIODE', severity: 'moyenne', room, reportId: st.lastReport!.id,
        cashier: st.lastReport!.cashier, date: label(st.lastReport!),
        message: `Chambre ${room} : dernière arrivée le ${label(st.lastReport!)}, aucun départ déclaré depuis.` });
      closeStay(room, st, null, 'EN_COURS', endDay);
    }
  }

  const sum = (f: (r: CashReport) => number) => reports.reduce((s, r) => s + f(r), 0);
  const pos = (st: Stay[]) => st.reduce((s, x) => s + Math.max(0, x.balance ?? 0), 0);
  const of = (k: Stay['status']) => stays.filter((x) => x.status === k);
  for (const [room, st] of rooms) flushFreePaid(room, st);
  const hiddenStays: HiddenStay[] = hidden.map(({ idx, ...h }) => {
    const hist = priceHistory.get(h.room) ?? [];
    const before = hist.filter((x) => x.idx <= idx);
    const ref = before.length ? before[before.length - 1].price : (hist.find((x) => x.idx > idx)?.price ?? null);
    return { ...h, referencePrice: ref,
      balanceMin: ref === null ? null : Math.max(0, ref * h.nightsMin - h.paid),
      balanceMax: ref === null ? null : Math.max(0, ref * h.nightsMax - h.paid) };
  });
  stays.sort((a, b) => a.room.localeCompare(b.room) || a.checkInReport.localeCompare(b.checkInReport));
  return {
    period: { from: reports[0]?.reportDate ?? '', to: last?.reportDate ?? '' },
    reports, anomalies, openRooms, stays, hiddenStays,
    totals: {
      reports: reports.length,
      doubleArrivals: anomalies.filter((a) => a.code === 'DOUBLE_ARRIVEE').length,
      doubleDepartures: anomalies.filter((a) => a.code === 'DOUBLE_DEPART').length,
      declaredRevenue: sum((r) => r.declaredRevenue ?? r.payments.reduce((s, p) => s + p.amount, 0)),
      expenses: sum((r) => r.expenses.reduce((s, e) => s + e.amount, 0)),
      bossWithdrawals: sum((r) => r.expenses.filter((e) => e.category === 'BOSS').reduce((s, e) => s + e.amount, 0)),
      commissions: sum((r) => r.expenses.filter((e) => e.category === 'COMMISSION').reduce((s, e) => s + e.amount, 0)),
      bonuses: sum((r) => r.expenses.filter((e) => e.category === 'BONUS').reduce((s, e) => s + e.amount, 0)),
      declaredDeposits: sum((r) => r.declaredDeposit ?? 0),
      stays: stays.length,
      staysWithoutCheckout: of('SANS_CHECKOUT').length,
      staysInProgress: of('EN_COURS').length,
      due: stays.reduce((s, x) => s + (x.due ?? 0), 0),
      paid: stays.reduce((s, x) => s + (x.due === null ? 0 : x.paid), 0),
      balanceCheckout: pos(of('CHECKOUT')),
      balanceWithoutCheckout: pos(of('SANS_CHECKOUT')),
      balanceInProgress: pos(of('EN_COURS')),
      paidInAdvance: stays.reduce((s, x) => s + Math.max(0, -(x.balance ?? 0)), 0),
      hiddenStays: hiddenStays.length,
      hiddenBalanceMin: hiddenStays.reduce((s, x) => s + (x.balanceMin ?? 0), 0),
      hiddenBalanceMax: hiddenStays.reduce((s, x) => s + (x.balanceMax ?? 0), 0),
      byCashier,
    },
  };
}

export interface AnalyzeOptions {
  /** Début de la période auditée (aaaa-mm-jj, inclus). Les rapports antérieurs servent à connaître les séjours déjà ouverts. */
  from?: string;
  /** Fin de la période auditée (aaaa-mm-jj, incluse). */
  to?: string;
}

/**
 * Audit d'une période. L'analyse est toujours faite sur TOUS les rapports fournis (pour connaître l'état
 * de chaque chambre au début de la période), puis le résultat est restreint à la période :
 *  - rapports, anomalies et séjours cachés dont le rapport tombe dans la période ;
 *  - séjours qui chevauchent la période (présentés en entier) ;
 *  - totaux recalculés sur ce périmètre.
 */
export function analyzeCashReports(reports: CashReport[], options: AnalyzeOptions = {}): CashAuditResult {
  const ordered = mergeReports(reports);
  const full = analyzeAll(ordered);
  const { from, to } = options;
  if (!from && !to) return full;
  const inP = (d: string) => (!from || d >= from) && (!to || d <= to);
  const dateOf = new Map(ordered.map((r) => [r.id, r.reportDate]));
  const repP = ordered.filter((r) => inP(r.reportDate));
  const ids = new Set(repP.map((r) => r.id));
  const anomalies = full.anomalies.filter((a) => ids.has(a.reportId));
  const stays = full.stays.filter((s) => {
    const start = dateOf.get(s.checkInReport)!;
    const end = s.endReport ? dateOf.get(s.endReport)! : '9999-12-31';
    return (!to || start <= to) && (!from || end >= from);
  });
  const hiddenStays = full.hiddenStays.filter((h) => ids.has(h.secondCheckoutReport));
  const openRooms = [...new Set(stays.filter((s) => {
    const end = s.endReport ? dateOf.get(s.endReport)! : '9999-12-31';
    return !to || end > to;
  }).map((s) => s.room))].sort();
  const byCashier: CashAuditResult['totals']['byCashier'] = {};
  for (const a of anomalies) {
    if (a.code !== 'DOUBLE_ARRIVEE' && a.code !== 'DOUBLE_DEPART') continue;
    byCashier[a.cashier] ??= { doubleArrivals: 0, doubleDepartures: 0 };
    byCashier[a.cashier][a.code === 'DOUBLE_ARRIVEE' ? 'doubleArrivals' : 'doubleDepartures'] += 1;
  }
  const sum = (f: (r: CashReport) => number) => repP.reduce((s, r) => s + f(r), 0);
  const cat = (c: Expense['category']) => sum((r) => r.expenses.filter((e) => e.category === c).reduce((s, e) => s + e.amount, 0));
  const pos = (st: Stay[]) => st.reduce((s, x) => s + Math.max(0, x.balance ?? 0), 0);
  const of = (k: Stay['status']) => stays.filter((x) => x.status === k);
  return {
    period: { from: from ?? repP[0]?.reportDate ?? '', to: to ?? repP[repP.length - 1]?.reportDate ?? '' },
    reports: repP, anomalies, openRooms, stays, hiddenStays,
    totals: {
      reports: repP.length,
      doubleArrivals: anomalies.filter((a) => a.code === 'DOUBLE_ARRIVEE').length,
      doubleDepartures: anomalies.filter((a) => a.code === 'DOUBLE_DEPART').length,
      declaredRevenue: sum((r) => r.declaredRevenue ?? r.payments.reduce((s, p) => s + p.amount, 0)),
      expenses: sum((r) => r.expenses.reduce((s, e) => s + e.amount, 0)),
      bossWithdrawals: cat('BOSS'), commissions: cat('COMMISSION'), bonuses: cat('BONUS'),
      declaredDeposits: sum((r) => r.declaredDeposit ?? 0),
      stays: stays.length,
      staysWithoutCheckout: of('SANS_CHECKOUT').length,
      staysInProgress: of('EN_COURS').length,
      due: stays.reduce((s, x) => s + (x.due ?? 0), 0),
      paid: stays.reduce((s, x) => s + (x.due === null ? 0 : x.paid), 0),
      balanceCheckout: pos(of('CHECKOUT')),
      balanceWithoutCheckout: pos(of('SANS_CHECKOUT')),
      balanceInProgress: pos(of('EN_COURS')),
      paidInAdvance: stays.reduce((s, x) => s + Math.max(0, -(x.balance ?? 0)), 0),
      hiddenStays: hiddenStays.length,
      hiddenBalanceMin: hiddenStays.reduce((s, x) => s + (x.balanceMin ?? 0), 0),
      hiddenBalanceMax: hiddenStays.reduce((s, x) => s + (x.balanceMax ?? 0), 0),
      byCashier,
    },
  };
}

export const fmt = (n: number) => `${n.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} FCFA`;
