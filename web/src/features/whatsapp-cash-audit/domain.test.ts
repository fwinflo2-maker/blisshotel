// Tests du moteur d'analyse — données fictives, aucune donnée réelle de l'hôtel.
// Lancer : node --experimental-strip-types --test src/features/whatsapp-cash-audit/domain.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppExport, analyzeCashReports, toAmount } from './domain.ts';

const EXPORT = `01/12/2026, 19:00 - Alice: Rapport du 01/12/2026
Service : 08h-18h
Caissière : Alice

Check in :
Ch302 à 25.000
205 : 20000

Sieste : /

Check out : 101,102

Paiement :
Ch302 : 25.000
101 : 40000

Recette : 65.000Fcfa

Dépenses :
-5000 commission ch302
-10.000(…)

Versement : 45.000

Taux d’occupation : 12 sur 25
02/12/2026, 08:30 - Bob: Rapport du 01/12/2026
Service : 18h-08h
Caissier : bob

Check in :
302 à 25000

Check out : 101

Paiement :
302 : 25000

Recette : 25000

Versements : 25000

Taux d’occupation : 13
02/12/2026, 19:10 - Alice: Rapport du 02/12/2026
Service : 08h à 18h
Caissier : Alice

Check in : /

Check out : 302, 205

Paiement :
205 : 20000

Recette : 30000

Versement : 30000
`;

test('montants FCFA dans tous les formats', () => {
  assert.equal(toAmount('125.000Fcfa'), 125000);
  assert.equal(toAmount('30 000'), 30000);
  assert.equal(toAmount('-20.000(…)'), 20000);
  assert.equal(toAmount('à 25000'), 25000);
});

test('parse les rapports dans l’ordre réel des services', () => {
  const reports = parseWhatsAppExport(EXPORT);
  assert.equal(reports.length, 3);
  assert.deepEqual(reports.map((r) => r.shift), ['JOUR', 'NUIT', 'JOUR']);
  assert.deepEqual(reports[0].checkIns.map((c) => [c.room, c.price]), [['302', 25000], ['205', 20000]]);
  assert.deepEqual(reports[0].checkOuts, ['101', '102']);
  assert.equal(reports[0].declaredRevenue, 65000);
  assert.equal(reports[0].occupancy, 12);
  assert.equal(reports[1].cashier, 'Bob');
});

test('détecte double arrivée, double départ et écarts arithmétiques', () => {
  const result = analyzeCashReports(parseWhatsAppExport(EXPORT));
  const codes = result.anomalies.map((a) => `${a.code}:${a.room ?? a.reportId}`);
  assert.ok(codes.includes('DOUBLE_ARRIVEE:302'));          // 302 arrive le 01 jour puis le 01 nuit
  assert.ok(codes.includes('DOUBLE_DEPART:101'));           // 101 part le 01 jour puis le 01 nuit
  assert.ok(codes.includes('RECETTE_DIFFERENTE_DES_PAIEMENTS:2026-12-02-J-alice')); // 30 000 déclarés, 20 000 payés
  assert.ok(codes.includes('VERSEMENT_INCOHERENT:2026-12-01-J-alice'));    // 65 000 − 15 000 ≠ 45 000
  assert.ok(codes.includes('SORTIE_BOSS_A_CONFIRMER:2026-12-01-J-alice'));
  assert.equal(result.totals.doubleArrivals, 1);
  assert.equal(result.totals.doubleDepartures, 1);
  assert.deepEqual(result.openRooms, []);
});

test('règle stricte : second check-in = nouveau séjour, paiement au séjour en cours', () => {
  const result = analyzeCashReports(parseWhatsAppExport(EXPORT));
  const s302 = result.stays.filter((s) => s.room === '302');
  assert.equal(s302.length, 2);
  // 1er séjour : check-in 01/12 jour, arrêté sans check-out par le check-in du 01/12 nuit
  assert.equal(s302[0].status, 'SANS_CHECKOUT');
  assert.equal(s302[0].paid, 25000);
  // 2e séjour : check-in 01/12 nuit, check-out 02/12 jour, 1 nuit à 25 000 payée
  assert.equal(s302[1].status, 'CHECKOUT');
  assert.equal(s302[1].nights, 1);
  assert.equal(s302[1].balance, 0);
  // 205 : check-in 01/12 à 20 000, payé au départ le 02/12 (paiement tardif admis)
  const s205 = result.stays.find((s) => s.room === '205')!;
  assert.equal(s205.paid, 20000);
  assert.equal(s205.balance, 0);
});

test('double check-out = séjour caché, valorisé avec les paiements de l’intervalle', () => {
  const result = analyzeCashReports(parseWhatsAppExport(EXPORT));
  assert.equal(result.hiddenStays.length, 1);
  const h = result.hiddenStays[0];
  assert.equal(h.room, '101');            // départs le 01 jour puis le 01 nuit, sans check-in
  assert.equal(h.paid, 40000);            // payé le 01 jour, après le premier départ
  assert.equal(h.referencePrice, null);   // aucun prix connu pour la 101 dans les rapports
  assert.ok(!result.anomalies.some((a) => a.code === 'PAIEMENT_SANS_SEJOUR' && a.room === '101'));
});

/* ---------- Outil général : plusieurs exports, formats, périodes ---------- */
import { mergeReports } from './domain.ts';

const IOS_EXPORT = `[03/12/2026 19:00:12] Alice: Rapport du 03/12/2026
Service : 08h-18h
Caissière : Alice
Check in :
302 à 20000
Paiement :
302 : 20000
Recette : 20000
Versement : 20000
[04/12/2026, 08:15:40] Bob: Rapport du 03/12/2026
Service : 18h-08h
Caissier : Bob
Check in :
302 à 25000
Check out : /
Paiement : /
Recette : 0
Versement : 0
`;

test('lit un export iPhone et un export Android au format 12 h', () => {
  const ios = parseWhatsAppExport(IOS_EXPORT);
  assert.equal(ios.length, 2);
  assert.deepEqual(ios.map((r) => r.id), ['2026-12-03-J-alice', '2026-12-03-N-bob']);
  const us = parseWhatsAppExport(`12/3/26, 7:05 PM - Alice: Rapport du 03/12/2026\nService : 08h-18h\nCheck in :\n201 à 15000\n12/13/26, 9:00 AM - Bob: bonjour`);
  assert.equal(us.length, 1);
  assert.equal(us[0].postedAt, '2026-12-03T19:05');
  assert.deepEqual(us[0].checkIns.map((c) => c.room), ['201']);
});

test('fusionne deux exports qui se chevauchent sans compter deux fois un service', () => {
  const a = parseWhatsAppExport(EXPORT);
  const b = parseWhatsAppExport(EXPORT.split('02/12/2026, 08:30')[0]); // même début, export plus court
  const merged = mergeReports(a, b);
  assert.equal(merged.length, a.length);
  assert.deepEqual(merged.map((r) => r.seq), [1, 2, 3]);
});

test('une période tient compte des séjours ouverts avant son début', () => {
  const all = parseWhatsAppExport(IOS_EXPORT);
  const res = analyzeCashReports(all, { from: '2026-12-03', to: '2026-12-03' });
  assert.equal(res.totals.doubleArrivals, 1);       // 302 : check-in jour puis check-in nuit
  const later = analyzeCashReports(all, { from: '2026-12-04' });
  assert.equal(later.totals.reports, 0);            // aucun service le 04
  assert.deepEqual(later.openRooms, ['302']);       // mais la 302 est toujours occupée
});

test('signale les lignes non reconnues et les chambres hors liste', () => {
  const txt = `01/12/2026, 19:00 - Alice: Rapport du 01/12/2026\nService : 08h-18h\nCheck in :\nchambre bleue à 20000\n999 à 20000\nPaiement :\n201 : beaucoup`;
  const [r] = parseWhatsAppExport(txt, { rooms: ['201', '202'] });
  assert.equal(r.checkIns.length, 0);
  assert.equal(r.unparsedLines.length, 3);
  const codes = analyzeCashReports([r]).anomalies.map((a) => a.code);
  assert.ok(codes.includes('CHAMBRE_INCONNUE'));
  assert.ok(codes.includes('LIGNE_NON_RECONNUE'));
});

test('alias de caissiers et bénéficiaire de bonus reconnus sans nom codé en dur', () => {
  const txt = `01/12/2026, 19:00 - +242 06 000 0000: Rapport du 01/12/2026\nService : 08h-18h\nCaissier : exauce\nDépenses :\n-4000 bonus Exaucé conversion 301`;
  const [r] = parseWhatsAppExport(txt, { cashierAliases: { exauce: 'Exaucé' } });
  assert.equal(r.cashier, 'Exaucé');
  const res = analyzeCashReports([r]);
  assert.equal(res.reports[0].expenses[0].category, 'BONUS');
  assert.equal(res.reports[0].expenses[0].beneficiary, 'Exaucé');
});
