/**
 * Calculs d'affichage de l'audit de caisse WhatsApp.
 * Module pur : il lit uniquement la sortie de `analyzeCashReports` (domain.ts) et ne la modifie jamais.
 * Aucun chiffre n'est inventé : tout vient des rapports analysés.
 */
import { fmt, type Anomaly, type CashAuditResult, type CashReport, type Expense, type HiddenStay, type Stay } from './domain.ts';

type Report = Omit<CashReport, 'rawText'> & { rawText?: string };
export type AuditInput = Omit<CashAuditResult, 'reports'> & { reports: Report[] };

/* ------------------------------------------------------------------ formats */

export const pct = (part: number, whole: number): number | null => (whole > 0 ? (part / whole) * 100 : null);
export const pctText = (value: number | null): string => (value === null ? '—' : `${value.toFixed(1).replace('.', ',')} %`);
export const money = (value: number | null): string => (value === null ? '—' : fmt(value));
export const serviceLabel = (r: Pick<Report, 'reportDate' | 'shift'>): string =>
  `${r.reportDate.slice(8, 10)}/${r.reportDate.slice(5, 7)} ${r.shift === 'JOUR' ? 'jour' : 'nuit'}`;
const norm = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export const revenueOf = (r: Report): number => r.declaredRevenue ?? sum(r.payments.map((p) => p.amount));
export const expensesOf = (r: Report, category?: Expense['category'] | 'EXPLOITATION'): number =>
  sum(r.expenses.filter((e) => category === undefined || (category === 'EXPLOITATION' ? !e.category : e.category === category)).map((e) => e.amount));

/* ------------------------------------------------------------------ synthèse */

export interface FinanceTotals {
  revenue: number;
  paymentsListed: number;
  expenses: number;
  declaredDeposits: number;
  expectedDeposits: number;
  boss: number;
  commissions: number;
  bonuses: number;
  /** dépenses − sorties boss : valeur utilisée par l'audit initial */
  expensesWithoutBoss: number;
  /** dépenses − sorties boss − commissions − bonus */
  operatingExpenses: number;
  /** versements déclarés + sorties boss */
  depositsWithoutBoss: number;
  bossPctOfRevenue: number | null;
  bossPctOfExpenses: number | null;
  commissionPctOfRevenue: number | null;
}

export function financeTotals(reports: Report[]): FinanceTotals {
  const revenue = sum(reports.map(revenueOf));
  const expenses = sum(reports.map((r) => expensesOf(r)));
  const boss = sum(reports.map((r) => expensesOf(r, 'BOSS')));
  const commissions = sum(reports.map((r) => expensesOf(r, 'COMMISSION')));
  const bonuses = sum(reports.map((r) => expensesOf(r, 'BONUS')));
  const declaredDeposits = sum(reports.map((r) => r.declaredDeposit ?? 0));
  return {
    revenue,
    paymentsListed: sum(reports.map((r) => sum(r.payments.map((p) => p.amount)))),
    expenses,
    declaredDeposits,
    expectedDeposits: sum(reports.map((r) => revenueOf(r) - expensesOf(r))),
    boss, commissions, bonuses,
    expensesWithoutBoss: expenses - boss,
    operatingExpenses: expenses - boss - commissions - bonuses,
    depositsWithoutBoss: declaredDeposits + boss,
    bossPctOfRevenue: pct(boss, revenue),
    bossPctOfExpenses: pct(boss, expenses),
    commissionPctOfRevenue: pct(commissions, revenue),
  };
}

export interface MajorPoint { level: 'haute' | 'moyenne'; text: string }

/** « Points majeurs » : uniquement ce que les anomalies et totaux établissent. */
export function majorPoints(result: AuditInput): MajorPoint[] {
  const t = result.totals;
  const f = financeTotals(result.reports);
  const points: MajorPoint[] = [];
  if (t.doubleArrivals) points.push({ level: 'haute', text: `${t.doubleArrivals} doubles check-in : une chambre reçoit un second client sans départ déclaré. Reste à payer sur ces séjours : ${fmt(t.balanceWithoutCheckout)}.` });
  if (t.doubleDepartures) points.push({ level: 'haute', text: `${t.doubleDepartures} doubles check-out : un client semble avoir occupé la chambre sans arrivée déclarée (reste estimé de ${fmt(t.hiddenBalanceMin)} à ${fmt(t.hiddenBalanceMax)}).` });
  if (f.boss) points.push({ level: 'haute', text: `${fmt(f.boss)} de sorties « (…) » pour le boss, soit ${pctText(f.bossPctOfRevenue)} de la recette et ${pctText(f.bossPctOfExpenses)} des dépenses : chacune doit être confirmée par le boss.` });
  const gaps = result.anomalies.filter((a) => a.code === 'RECETTE_DIFFERENTE_DES_PAIEMENTS' || a.code === 'VERSEMENT_INCOHERENT');
  if (gaps.length) points.push({ level: 'moyenne', text: `${gaps.length} rapport(s) où la recette, les paiements ou le versement ne concordent pas.` });
  const orphan = result.anomalies.filter((a) => a.code === 'PAIEMENT_SANS_SEJOUR');
  if (orphan.length) points.push({ level: 'moyenne', text: `${orphan.length} paiement(s) pour ${fmt(sum(orphan.map((a) => a.amount ?? 0)))} encaissés hors de tout séjour déclaré.` });
  const unpaid = t.balanceCheckout + t.balanceWithoutCheckout + t.balanceInProgress;
  if (unpaid) points.push({ level: 'moyenne', text: `Reste à payer sur les séjours chiffrés : ${fmt(unpaid)} (hors séjours cachés).` });
  return points;
}

/* ------------------------------------------------------------------ encaissements */

export interface CashierFinance {
  cashier: string;
  reports: number;
  revenue: number;
  expenses: number;
  declaredDeposits: number;
  expectedDeposits: number;
  /** versement déclaré − (recette − dépenses) ; négatif = il manque de l'argent */
  depositGap: number;
  boss: number;
  bossPctOfRevenue: number | null;
  commissions: number;
  commissionPctOfRevenue: number | null;
  bonuses: number;
  doubleArrivals: number;
  doubleDepartures: number;
}

export function cashierFinance(result: AuditInput): CashierFinance[] {
  const names = [...new Set(result.reports.map((r) => r.cashier))];
  return names.map((cashier) => {
    const own = result.reports.filter((r) => r.cashier === cashier);
    const f = financeTotals(own);
    const doubles = result.totals.byCashier[cashier] ?? { doubleArrivals: 0, doubleDepartures: 0 };
    const comparable = own.filter((r) => r.declaredDeposit !== null);
    return {
      cashier, reports: own.length, revenue: f.revenue, expenses: f.expenses, declaredDeposits: f.declaredDeposits, expectedDeposits: f.expectedDeposits,
      depositGap: sum(comparable.map((r) => (r.declaredDeposit ?? 0) - (revenueOf(r) - expensesOf(r)))),
      boss: f.boss, bossPctOfRevenue: pct(f.boss, f.revenue), commissions: f.commissions, commissionPctOfRevenue: pct(f.commissions, f.revenue), bonuses: f.bonuses,
      doubleArrivals: doubles.doubleArrivals, doubleDepartures: doubles.doubleDepartures,
    };
  }).sort((a, b) => b.revenue - a.revenue);
}

export type ControlKind = 'RECETTE_DIFFERENTE' | 'VERSEMENT_DIFFERENT' | 'RECETTE_NON_DECLAREE';
export interface ReportControl {
  kind: ControlKind;
  reportId: string;
  service: string;
  cashier: string;
  declared: number | null;
  expected: number;
  gap: number | null;
  reading: string;
}

export function reportControls(reports: Report[]): ReportControl[] {
  const rows: ReportControl[] = [];
  for (const r of reports) {
    const paid = sum(r.payments.map((p) => p.amount));
    const base = { reportId: r.id, service: serviceLabel(r), cashier: r.cashier };
    if (r.declaredRevenue === null) {
      if (paid > 0) rows.push({ ...base, kind: 'RECETTE_NON_DECLAREE', declared: null, expected: paid, gap: null, reading: 'Aucune recette n’est écrite : la somme des paiements listés est retenue.' });
    } else if (r.declaredRevenue !== paid) {
      const gap = r.declaredRevenue - paid;
      rows.push({ ...base, kind: 'RECETTE_DIFFERENTE', declared: r.declaredRevenue, expected: paid, gap, reading: gap > 0 ? 'La recette annoncée dépasse les paiements listés : des paiements ne sont pas détaillés.' : 'Les paiements listés dépassent la recette annoncée.' });
    }
    if (r.declaredRevenue !== null && r.declaredDeposit !== null) {
      const expected = r.declaredRevenue - expensesOf(r);
      if (expected !== r.declaredDeposit) {
        const gap = r.declaredDeposit - expected;
        rows.push({ ...base, kind: 'VERSEMENT_DIFFERENT', declared: r.declaredDeposit, expected, gap, reading: gap < 0 ? 'Le versement déclaré est inférieur à recette − dépenses.' : 'Le versement déclaré dépasse recette − dépenses.' });
      }
    }
  }
  return rows;
}

/* ------------------------------------------------------------------ sorties boss */

export interface BossRow {
  reportId: string;
  service: string;
  cashier: string;
  serviceRevenue: number;
  amount: number;
  pctOfServiceRevenue: number | null;
  declaredDeposit: number | null;
  reading: string;
  highlight: boolean;
}

export const BOSS_HIGHLIGHT_PCT = 50;

export function bossRows(reports: Report[]): BossRow[] {
  const rows: BossRow[] = [];
  for (const r of reports) {
    const amount = expensesOf(r, 'BOSS');
    if (!amount) continue;
    const serviceRevenue = revenueOf(r);
    const share = pct(amount, serviceRevenue);
    const highlight = share !== null && share >= BOSS_HIGHLIGHT_PCT;
    rows.push({
      reportId: r.id, service: serviceLabel(r), cashier: r.cashier, serviceRevenue, amount, pctOfServiceRevenue: share, declaredDeposit: r.declaredDeposit, highlight,
      reading: share === null ? 'Aucune recette ce service.' : share >= 100 ? 'La sortie égale ou dépasse la recette du service.' : highlight ? 'La sortie absorbe la moitié ou plus de la recette du service.' : 'À faire confirmer par le boss.',
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ prix de référence */

/** Prix de la nuit d'une chambre au moment d'un rapport : dernier check-in chiffré connu, sinon le suivant. */
export function referencePrice(reports: Report[], room: string, atSeq: number): number | null {
  const priced = reports
    .flatMap((r) => r.checkIns.filter((c) => c.room === room && c.price !== null).map((c) => ({ seq: r.seq, price: c.price as number })))
    .sort((a, b) => a.seq - b.seq);
  const before = priced.filter((p) => p.seq <= atSeq);
  if (before.length) return before[before.length - 1].price;
  return priced.find((p) => p.seq > atSeq)?.price ?? null;
}

/* ------------------------------------------------------------------ commissions */

export interface CommissionRow {
  reportId: string;
  service: string;
  cashier: string;
  rooms: string[];
  /** true : aucune chambre citée, les chambres en check-in du rapport sont utilisées */
  roomsInferred: boolean;
  label: string;
  amount: number;
  pctOfServiceRevenue: number | null;
  pctOfNight: number | null;
  notes: string[];
}

export interface CommissionSummary {
  rows: CommissionRow[];
  total: number;
  pctOfRevenue: number | null;
  /** moyenne, sur les couples (commission, chambre) chiffrés, de (commission ÷ chambres citées) ÷ prix de la nuit */
  averagePctOfNight: number | null;
  repeatedRooms: Record<string, number>;
  /** le bénéficiaire d'une commission n'est jamais nommé dans les rapports */
  beneficiaryNeverNamed: boolean;
}

const hasAnomaly = (anomalies: Anomaly[], code: Anomaly['code'], reportId: string, room: string) =>
  anomalies.some((a) => a.code === code && a.reportId === reportId && a.room === room);

export function commissionSummary(result: AuditInput): CommissionSummary {
  const rows: CommissionRow[] = [];
  const rates: number[] = [];
  const occurrences: Record<string, number> = {};
  const all = result.reports;
  const totalRevenue = sum(all.map(revenueOf));
  for (const r of all) {
    for (const e of r.expenses.filter((x) => x.category === 'COMMISSION')) {
      const inferred = e.roomRefs.length === 0;
      const rooms = inferred ? [...new Set(r.checkIns.map((c) => c.room))] : [...new Set(e.roomRefs)];
      const perRoom = rooms.length ? e.amount / rooms.length : 0;
      const roomRates = rooms
        .map((room) => ({ room, price: referencePrice(all, room, r.seq) }))
        .filter((x): x is { room: string; price: number } => x.price !== null && x.price > 0)
        .map((x) => (perRoom / x.price) * 100);
      rates.push(...roomRates);
      const notes: string[] = [];
      for (const room of rooms) {
        occurrences[room] = (occurrences[room] ?? 0) + 1;
        if (hasAnomaly(result.anomalies, 'DOUBLE_ARRIVEE', r.id, room)) notes.push(`Chambre ${room} : commission sur un second check-in sans check-out.`);
        if (!inferred && !r.checkIns.some((c) => c.room === room)) notes.push(`Chambre ${room} : aucun check-in de cette chambre dans ce service.`);
      }
      if (inferred && !rooms.length) notes.push('Aucune chambre citée ni check-in dans ce service.');
      rows.push({
        reportId: r.id, service: serviceLabel(r), cashier: r.cashier, rooms, roomsInferred: inferred, label: e.label, amount: e.amount,
        pctOfServiceRevenue: pct(e.amount, revenueOf(r)), pctOfNight: roomRates.length ? sum(roomRates) / roomRates.length : null, notes,
      });
    }
  }
  const repeatedRooms = Object.fromEntries(Object.entries(occurrences).filter(([, count]) => count > 1));
  for (const row of rows) {
    for (const room of row.rooms) if (repeatedRooms[room]) row.notes.push(`Chambre ${room} commissionnée ${repeatedRooms[room]} fois sur la période.`);
  }
  const total = sum(rows.map((row) => row.amount));
  return { rows, total, pctOfRevenue: pct(total, totalRevenue), averagePctOfNight: rates.length ? sum(rates) / rates.length : null, repeatedRooms, beneficiaryNeverNamed: rows.length > 0 };
}

/* ------------------------------------------------------------------ bonus */

export interface BonusRow {
  reportId: string;
  service: string;
  writtenBy: string;
  beneficiary: string | null;
  rooms: string[];
  label: string;
  amount: number;
  perRoom: number | null;
  notes: string[];
}

export function bonusRows(result: AuditInput): BonusRow[] {
  const rows: BonusRow[] = [];
  for (const r of result.reports) {
    for (const e of r.expenses.filter((x) => x.category === 'BONUS')) {
      const rooms = [...new Set(e.roomRefs)];
      const notes: string[] = [];
      if (e.beneficiary && norm(e.beneficiary) === norm(r.cashier)) notes.push('Bonus inscrit par le caissier qui le reçoit.');
      for (const room of rooms) if (hasAnomaly(result.anomalies, 'DOUBLE_ARRIVEE', r.id, room)) notes.push(`Chambre ${room} : bonus versé sur un second check-in.`);
      rows.push({ reportId: r.id, service: serviceLabel(r), writtenBy: r.cashier, beneficiary: e.beneficiary ?? null, rooms, label: e.label, amount: e.amount, perRoom: rooms.length ? e.amount / rooms.length : null, notes });
    }
  }
  // barème : montant par chambre différent d'un caissier à l'autre
  const scales = new Map<string, Set<number>>();
  for (const row of rows) {
    if (row.perRoom === null) continue;
    const key = row.beneficiary ?? row.writtenBy;
    scales.set(key, (scales.get(key) ?? new Set()).add(row.perRoom));
  }
  const distinct = new Set([...scales.values()].flatMap((set) => [...set]));
  if (distinct.size > 1) {
    for (const row of rows) if (row.perRoom !== null) row.notes.push(`Barème : ${fmt(row.perRoom)} par chambre ; il varie selon les bonus (${[...distinct].sort((a, b) => a - b).map((v) => fmt(v)).join(', ')}).`);
  }
  return rows;
}

/* ------------------------------------------------------------------ séjours : synthèses */

export interface StatusSummary { status: Stay['status']; stays: number; due: number; paid: number; balance: number }

export function statusSummaries(stays: Stay[]): StatusSummary[] {
  return (['CHECKOUT', 'SANS_CHECKOUT', 'EN_COURS'] as const).map((status) => {
    const own = stays.filter((s) => s.status === status);
    return {
      status, stays: own.length,
      due: sum(own.map((s) => s.due ?? 0)),
      paid: sum(own.map((s) => (s.due === null ? 0 : s.paid))),
      balance: sum(own.map((s) => Math.max(0, s.balance ?? 0))),
    };
  });
}

export const underpaidCheckouts = (stays: Stay[]): Stay[] =>
  stays.filter((s) => s.status === 'CHECKOUT' && (s.balance ?? 0) > 0).sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0));

/* ------------------------------------------------------------------ exemples du mode d'emploi */

export interface Examples {
  completeSale: Stay | null;
  doubleCheckIn: Stay | null;
  doubleCheckOut: HiddenStay | null;
}

export function pickExamples(result: Pick<AuditInput, 'stays' | 'hiddenStays'>): Examples {
  const settled = result.stays
    .filter((s) => s.status === 'CHECKOUT' && s.due !== null && s.due > 0 && (s.balance ?? 0) >= 0)
    .sort((a, b) => (a.balance ?? 0) - (b.balance ?? 0) || (b.due ?? 0) - (a.due ?? 0));
  const doubleCheckIn = result.stays
    .filter((s) => s.status === 'SANS_CHECKOUT' && (s.balance ?? 0) > 0)
    .sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))[0] ?? null;
  const doubleCheckOut = [...result.hiddenStays].sort((a, b) => (b.balanceMax ?? -1) - (a.balanceMax ?? -1))[0] ?? null;
  return { completeSale: settled[0] ?? null, doubleCheckIn, doubleCheckOut };
}

/* ------------------------------------------------------------------ annexe C : chronologie par chambre */

export type TimelineKind = 'CHECK_OUT' | 'CHECK_IN' | 'SIESTE' | 'PAIEMENT' | 'COMMISSION' | 'BONUS';
export interface TimelineEvent {
  seq: number;
  service: string;
  cashier: string;
  kind: TimelineKind;
  text: string;
  /** second check-in ou second check-out de suite */
  warning: boolean;
}

export interface RoomTimeline {
  room: string;
  events: TimelineEvent[];
  stays: { stay: Stay; sentence: string }[];
  hiddenStays: { hidden: HiddenStay; sentence: string }[];
  orphanPayments: { service: string; cashier: string; amount: number }[];
}

export function staySentence(stay: Stay): string {
  const base = `Séjour du ${stay.checkInDate} (${stay.cashier})`;
  const end = stay.status === 'CHECKOUT' ? `terminé par un check-out le ${stay.endDate}`
    : stay.status === 'SANS_CHECKOUT' ? `arrêté par un nouveau check-in sans check-out le ${stay.endDate}`
      : 'client encore en chambre à la fin de la période';
  const price = stay.price === null || stay.due === null ? 'prix non annoncé, montant dû non chiffré' : `${fmt(stay.price).replace(' FCFA', '')} × ${stay.nights} nuit${stay.nights > 1 ? 's' : ''} = ${fmt(stay.due)}`;
  const tail = stay.balance === null ? `payé ${fmt(stay.paid)}` : stay.balance > 0 ? `payé ${fmt(stay.paid)} ; reste ${fmt(stay.balance)}` : stay.balance < 0 ? `payé ${fmt(stay.paid)} ; payé d’avance ${fmt(-stay.balance)}` : `payé ${fmt(stay.paid)} ; soldé`;
  return `${base}, ${end} : ${price} ; ${tail}.`;
}

export function hiddenSentence(h: HiddenStay): string {
  const nights = h.nightsMin === h.nightsMax ? `${h.nightsMax} nuit${h.nightsMax > 1 ? 's' : ''}` : `${h.nightsMin} à ${h.nightsMax} nuits`;
  const price = h.referencePrice === null ? 'prix de référence inconnu' : `prix de référence ${fmt(h.referencePrice)}`;
  const rest = h.balanceMin === null || h.balanceMax === null ? 'reste non chiffré' : `reste de ${fmt(h.balanceMin)} à ${fmt(h.balanceMax)}`;
  return `Séjour caché entre le check-out du ${h.firstCheckoutDate} (${h.firstCashier}) et celui du ${h.secondCheckoutDate} (${h.secondCashier}) : ${nights}, ${price}, payé ${fmt(h.paid)}, ${rest}.`;
}

export function roomTimelines(result: AuditInput): RoomTimeline[] {
  const rooms = new Set<string>();
  const events = new Map<string, TimelineEvent[]>();
  const push = (room: string, event: TimelineEvent) => {
    rooms.add(room);
    events.set(room, [...(events.get(room) ?? []), event]);
  };
  const order: Record<TimelineKind, number> = { CHECK_OUT: 0, CHECK_IN: 1, SIESTE: 2, PAIEMENT: 3, COMMISSION: 4, BONUS: 5 };
  for (const r of result.reports) {
    const common = { seq: r.seq, service: serviceLabel(r), cashier: r.cashier };
    for (const room of new Set(r.checkOuts)) {
      const second = hasAnomaly(result.anomalies, 'DOUBLE_DEPART', r.id, room);
      push(room, { ...common, kind: 'CHECK_OUT', text: second ? 'Check-out (second check-out sans check-in)' : 'Check-out', warning: second });
    }
    for (const c of r.checkIns) {
      const second = hasAnomaly(result.anomalies, 'DOUBLE_ARRIVEE', r.id, c.room);
      push(c.room, { ...common, kind: 'CHECK_IN', text: `Check-in${c.price === null ? ', prix non annoncé' : ` à ${fmt(c.price)}`}${second ? ' (second check-in sans check-out)' : ''}`, warning: second });
    }
    for (const s of r.siestas) push(s.room, { ...common, kind: 'SIESTE', text: `Sieste${s.price === null ? '' : ` à ${fmt(s.price)}`} (hors cycle)`, warning: false });
    for (const p of r.payments) push(p.room, { ...common, kind: 'PAIEMENT', text: `Paiement ${fmt(p.amount)}`, warning: false });
    for (const e of r.expenses) {
      if (e.category !== 'COMMISSION' && e.category !== 'BONUS') continue;
      for (const room of new Set(e.roomRefs)) push(room, { ...common, kind: e.category, text: `${e.category === 'COMMISSION' ? 'Commission' : 'Bonus'} ${fmt(e.amount)} (${e.label})`, warning: false });
    }
  }
  for (const stay of result.stays) rooms.add(stay.room);
  for (const hidden of result.hiddenStays) rooms.add(hidden.room);
  const byId = new Map(result.reports.map((r) => [r.id, r]));
  const roomOrder = (a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true });
  return [...rooms].sort(roomOrder).map((room) => ({
    room,
    events: (events.get(room) ?? []).sort((a, b) => a.seq - b.seq || order[a.kind] - order[b.kind]),
    stays: result.stays.filter((s) => s.room === room).map((stay) => ({ stay, sentence: staySentence(stay) })),
    hiddenStays: result.hiddenStays.filter((h) => h.room === room).map((hidden) => ({ hidden, sentence: hiddenSentence(hidden) })),
    orphanPayments: result.anomalies.filter((a) => a.code === 'PAIEMENT_SANS_SEJOUR' && a.room === room).map((a) => ({
      service: byId.get(a.reportId) ? serviceLabel(byId.get(a.reportId) as Report) : a.date, cashier: a.cashier, amount: a.amount ?? 0,
    })),
  }));
}

/* ------------------------------------------------------------------ annexes A et B */

export interface ReportLine {
  report: Report;
  service: string;
  checkIns: number;
  checkOuts: number;
  paymentsListed: number;
  revenue: number | null;
  expenses: number;
  boss: number;
  commissionsAndBonuses: number;
  declaredDeposit: number | null;
  expectedDeposit: number | null;
  gap: number | null;
  hasGap: boolean;
}

export function reportLines(reports: Report[]): ReportLine[] {
  return reports.map((report) => {
    const paymentsListed = sum(report.payments.map((p) => p.amount));
    const expected = report.declaredRevenue === null ? null : report.declaredRevenue - expensesOf(report);
    const gap = expected === null || report.declaredDeposit === null ? null : report.declaredDeposit - expected;
    return {
      report, service: serviceLabel(report), checkIns: report.checkIns.length, checkOuts: new Set(report.checkOuts).size, paymentsListed,
      revenue: report.declaredRevenue, expenses: expensesOf(report), boss: expensesOf(report, 'BOSS'),
      commissionsAndBonuses: expensesOf(report, 'COMMISSION') + expensesOf(report, 'BONUS'),
      declaredDeposit: report.declaredDeposit, expectedDeposit: expected, gap,
      hasGap: (report.declaredRevenue !== null && report.declaredRevenue !== paymentsListed) || (gap !== null && gap !== 0),
    };
  });
}

export const expenseCategoryLabel = (category: Expense['category']): string =>
  category === 'BOSS' ? 'Sortie boss' : category === 'COMMISSION' ? 'Commission' : category === 'BONUS' ? 'Bonus' : 'Exploitation';

export interface ExpenseLine { service: string; cashier: string; label: string; rooms: string[]; amount: number; categoryLabel: string }

export function expenseLines(reports: Report[]): ExpenseLine[] {
  return reports.flatMap((r) => r.expenses.map((e) => ({
    service: serviceLabel(r), cashier: r.cashier, label: e.label || '(…)', rooms: e.roomRefs, amount: e.amount, categoryLabel: expenseCategoryLabel(e.category),
  })));
}
