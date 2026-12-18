// Tests des calculs d'affichage — données fictives, aucune donnée réelle de l'hôtel.
// Lancer : node --experimental-strip-types --test src/features/whatsapp-cash-audit/derived.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCashReports, parseWhatsAppExport } from './domain.ts';
import {
  bonusRows, bossRows, cashierFinance, commissionSummary, financeTotals, majorPoints, pct, pctText, pickExamples,
  referencePrice, reportControls, reportLines, roomTimelines, statusSummaries,
} from './derived.ts';

const EXPORT = `01/12/2026, 19:00 - Alice: Rapport du 01/12/2026
Service : 08h-18h
Caissière : Alice

Check in :
Ch302 à 25.000
205 : 20000

Sieste : /

Check out : 101

Paiement :
Ch302 : 10.000
205 : 20000

Recette : 30.000Fcfa

Dépenses :
-5000 commission ch302
-10.000(…)

Versement : 15.000

Taux d’occupation : 12 sur 25
02/12/2026, 08:30 - Bob: Rapport du 01/12/2026
Service : 18h-08h
Caissier : bob

Check in :
302 à 25000

Check out : 205

Paiement :
302 : 25000

Recette : 25000

Dépenses :
-15000(…)

Versements : 10000

Taux d’occupation : 13
02/12/2026, 19:10 - Alice: Rapport du 02/12/2026
Service : 08h à 18h
Caissier : Alice

Check in : /

Check out : 302, 205

Paiement :
205 : 20000

Recette : 30000

Dépenses :
-3000 bonus Alice ch302

Versement : 27000
`;

const result = analyzeCashReports(parseWhatsAppExport(EXPORT));

test('pourcentages : une décimale, virgule française, pas de division par zéro', () => {
  assert.equal(pctText(pct(25000, 85000)), '29,4 %');
  assert.equal(pctText(pct(1, 8)), '12,5 %');
  assert.equal(pct(5, 0), null);
  assert.equal(pctText(null), '—');
});

test('totaux : sorties boss, versements sans sorties boss, dépenses d’exploitation', () => {
  const f = financeTotals(result.reports);
  assert.equal(f.revenue, 85000);
  assert.equal(f.expenses, 33000);
  assert.equal(f.boss, 25000);
  assert.equal(f.commissions, 5000);
  assert.equal(f.bonuses, 3000);
  assert.equal(f.declaredDeposits, 52000);
  assert.equal(f.expectedDeposits, 52000);
  assert.equal(f.depositsWithoutBoss, 52000 + 25000);
  assert.equal(f.expensesWithoutBoss, 33000 - 25000);
  assert.equal(f.operatingExpenses, 0);
  assert.equal(pctText(f.bossPctOfRevenue), '29,4 %');
  assert.equal(pctText(f.bossPctOfExpenses), '75,8 %');
  assert.equal(pctText(f.commissionPctOfRevenue), '5,9 %');
  assert.equal(f.revenue, result.totals.declaredRevenue);
  assert.equal(f.boss, result.totals.bossWithdrawals);
});

test('sorties boss : pourcentage de la recette du service, surlignage à 50 % et plus', () => {
  const rows = bossRows(result.reports);
  assert.equal(rows.length, 2);
  assert.equal(pctText(rows[0].pctOfServiceRevenue), '33,3 %');
  assert.equal(rows[0].highlight, false);
  assert.equal(rows[1].amount, 15000);
  assert.equal(pctText(rows[1].pctOfServiceRevenue), '60,0 %');
  assert.equal(rows[1].highlight, true);
});

test('par caissier : pourcentages de sa propre recette', () => {
  const rows = cashierFinance(result);
  const alice = rows.find((r) => r.cashier.toLowerCase() === 'alice');
  const bob = rows.find((r) => r.cashier.toLowerCase() === 'bob');
  assert.ok(alice && bob);
  assert.equal(alice.revenue, 60000);
  assert.equal(pctText(alice.bossPctOfRevenue), '16,7 %');
  assert.equal(pctText(alice.commissionPctOfRevenue), '8,3 %');
  assert.equal(pctText(bob.bossPctOfRevenue), '60,0 %');
  assert.equal(bob.depositGap, 0);
});

test('contrôles par rapport : recette ≠ paiements, avec écart signé', () => {
  const controls = reportControls(result.reports);
  const revenue = controls.filter((c) => c.kind === 'RECETTE_DIFFERENTE');
  assert.equal(revenue.length, 1);
  assert.equal(revenue[0].declared, 30000);
  assert.equal(revenue[0].expected, 20000);
  assert.equal(revenue[0].gap, 10000);
  assert.equal(controls.filter((c) => c.kind === 'VERSEMENT_DIFFERENT').length, 0);
});

test('prix de référence : dernier prix connu, sinon le suivant', () => {
  assert.equal(referencePrice(result.reports, '302', 2), 25000);
  assert.equal(referencePrice(result.reports, '205', 3), 20000);
  assert.equal(referencePrice(result.reports, '999', 1), null);
});

test('commission : % de la recette du service et % du prix de la nuit', () => {
  const summary = commissionSummary(result);
  assert.equal(summary.rows.length, 1);
  assert.equal(summary.total, 5000);
  assert.equal(pctText(summary.pctOfRevenue), '5,9 %');
  const [row] = summary.rows;
  assert.deepEqual(row.rooms, ['302']);
  assert.equal(pctText(row.pctOfServiceRevenue), '16,7 %');
  assert.equal(pctText(row.pctOfNight), '20,0 %');
  assert.equal(pctText(summary.averagePctOfNight), '20,0 %');
  assert.equal(summary.beneficiaryNeverNamed, true);
});

test('bonus : inscrit par le bénéficiaire', () => {
  const rows = bonusRows(result);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 3000);
  assert.ok(rows[0].notes.some((n) => n.includes('qui le reçoit')));
});

test('exemples du mode d’emploi choisis dans les données analysées', () => {
  const examples = pickExamples(result);
  assert.equal(examples.doubleCheckIn?.room, '302');
  assert.equal(examples.doubleCheckIn?.balance, 15000);
  assert.equal(examples.doubleCheckOut?.room, '205');
  assert.equal(examples.completeSale?.status, 'CHECKOUT');
});

test('séjours : le reste à payer de l’un ne compense jamais celui d’un autre', () => {
  const summaries = statusSummaries(result.stays);
  const sansCheckout = summaries.find((s) => s.status === 'SANS_CHECKOUT');
  assert.equal(sansCheckout?.balance, 15000);
  assert.equal(sansCheckout?.balance, result.totals.balanceWithoutCheckout);
});

test('chronologie : second check-in et second check-out marqués, résultat de chaque séjour', () => {
  const rooms = roomTimelines(result);
  const r302 = rooms.find((r) => r.room === '302');
  assert.ok(r302);
  assert.equal(r302.events.filter((e) => e.warning).length, 1);
  assert.ok(r302.stays[0].sentence.startsWith('Séjour du 01/12 jour'));
  assert.ok(r302.stays[0].sentence.includes('reste 15 000 FCFA'));
  assert.ok(r302.stays[0].sentence.includes('arrêté par un nouveau check-in sans check-out'));
  const r205 = rooms.find((r) => r.room === '205');
  assert.ok(r205?.events.some((e) => e.kind === 'CHECK_OUT' && e.warning));
  assert.equal(r205?.hiddenStays.length, 1);
});

test('annexe A : une ligne par rapport, écarts surlignés', () => {
  const lines = reportLines(result.reports);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((l) => l.hasGap), [false, false, true]);
});

test('points majeurs issus des anomalies, sans accusation', () => {
  const points = majorPoints(result);
  assert.ok(points.some((p) => p.text.includes('doubles check-in')));
  assert.ok(points.some((p) => p.text.includes('sorties « (…) »')));
  assert.ok(points.every((p) => !/fraude|vol\b|voleur/i.test(p.text)));
});
