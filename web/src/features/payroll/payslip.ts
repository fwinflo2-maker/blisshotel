import { fcfa, monthLabel } from './domain';
import type { Employee, Entry } from './types';

const units = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const tens = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

function below100(value: number): string {
  if (value < 20) return units[value];
  if (value < 70) {
    const ten = Math.floor(value / 10);
    const unit = value % 10;
    return unit === 0 ? tens[ten] : `${tens[ten]}${unit === 1 ? ' et ' : '-'}${units[unit]}`;
  }
  if (value < 80) return value === 71 ? 'soixante et onze' : `soixante-${units[value - 60]}`;
  return value === 80 ? 'quatre-vingts' : `quatre-vingt-${units[value - 80]}`;
}

function below1000(value: number): string {
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  if (!hundred) return below100(rest);
  const head = hundred === 1 ? 'cent' : `${units[hundred]} cent${rest ? '' : 's'}`;
  return rest ? `${head} ${below100(rest)}` : head;
}

export function inWords(amount: number): string {
  const value = Math.round(amount);
  if (value === 0) return units[0];
  const millions = Math.floor(value / 1_000_000);
  const thousands = Math.floor(value / 1000) % 1000;
  const rest = value % 1000;
  const parts: string[] = [];
  if (millions) parts.push(`${below1000(millions)} million${millions > 1 ? 's' : ''}`);
  // « cent » et « vingt » restent invariables devant « mille ».
  if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands).replace(/(cent|vingt)s$/, '$1')} mille`);
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
}

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const date = (value: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(value.length === 10 ? `${value}T00:00:00Z` : value));

export type Slip = { employee: Employee; entry: Entry };

function page({ employee, entry }: Slip, today: string) {
  const rest = Number(entry.amount) - Number(entry.paid);
  const reference = `BH-${entry.month.replace('-', '')}-${entry.id.slice(-6).toUpperCase()}`;
  const rows = entry.payments.length
    ? entry.payments.map((payment, index) => `<tr><td>${date(payment.paidOn)}</td><td>${rest <= 0 && index === entry.payments.length - 1 ? 'Solde' : 'Avance'}${payment.note ? ` · ${escape(payment.note)}` : ''}</td><td>${escape(payment.method ?? '—')}</td><td class="n">${fcfa(payment.amount)}</td></tr>`).join('')
    : '<tr><td colspan="4" class="empty">Aucun versement enregistré</td></tr>';
  return `<section class="slip">
    ${entry.validatedAt ? '' : '<div class="draft">PROVISOIRE</div>'}
    <header>
      <div><div class="brand">BLISS HÔTEL</div><div class="sub">Brazzaville · République du Congo</div></div>
      <div class="right"><h1>Fiche de paie</h1><div class="period">${escape(monthLabel(entry.month))}</div><div class="sub">Réf. ${reference}</div></div>
    </header>
    <div class="who">
      <div><span>Employé</span><strong>${escape(employee.name)}</strong></div>
      <div><span>Poste</span><strong>${escape(employee.position ?? 'Non renseigné')}</strong></div>
      <div><span>Établie le</span><strong>${date(today)}</strong></div>
    </div>
    <div class="line total"><span>Salaire du mois</span><b>${fcfa(entry.amount)}</b></div>
    <h2>Versements</h2>
    <table><thead><tr><th>Date</th><th>Nature</th><th>Moyen</th><th class="n">Montant</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="line"><span>Total versé</span><b>${fcfa(entry.paid)}</b></div>
    <div class="net"><span>${rest > 0 ? 'Reste à payer' : 'Salaire entièrement réglé'}</span><b>${fcfa(rest > 0 ? rest : entry.paid)}</b></div>
    <p class="words">Salaire arrêté à la somme de <em>${inWords(Number(entry.amount))} francs CFA</em>.</p>
    ${entry.note ? `<p class="words">Observation : ${escape(entry.note)}</p>` : ''}
    <p class="words">${entry.validatedAt ? `Validé par ${escape(entry.validatedByName ?? '')} le ${date(entry.validatedAt)}.` : 'Salaire non encore validé : ce document est provisoire.'}</p>
    <div class="signs"><div><span>Signature de l’employé</span></div><div><span>Signature et cachet de la direction</span></div></div>
    <footer>BLISS HÔTEL — Document confidentiel destiné à son bénéficiaire.</footer>
  </section>`;
}

const styles = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box; margin: 0; padding: 0 }
body { font-family: "Segoe UI", Inter, Arial, sans-serif; color: #17251f; background: #e9e9e5; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.slip { position: relative; width: 210mm; min-height: 297mm; margin: 18px auto; padding: 20mm 18mm 14mm; background: #fff; display: flex; flex-direction: column; overflow: hidden }
header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 16px; border-bottom: 2px solid #173a2d }
.brand { font-size: 19px; font-weight: 800; letter-spacing: .22em; color: #173a2d }
.sub { font-size: 11px; color: #6d766f; margin-top: 4px }
.right { text-align: right }
h1 { font-size: 24px; font-weight: 300; letter-spacing: .02em }
.period { font-size: 13px; font-weight: 700; color: #a8865a; text-transform: capitalize; margin-top: 2px }
.who { display: grid; grid-template-columns: 2fr 1.5fr 1fr; gap: 18px; margin: 26px 0 30px }
.who span, h2, th, .signs span { display: block; font-size: 9.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: #8a918b }
.who strong { display: block; margin-top: 5px; font-size: 14px }
.line { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #e6e6e0; font-size: 13px }
.line.total { font-size: 16px; border-top: 1px solid #e6e6e0 }
h2 { margin: 28px 0 8px }
table { width: 100%; border-collapse: collapse; font-size: 12px }
th, td { text-align: left; padding: 9px 8px 9px 0; border-bottom: 1px solid #eeeee9 }
.n { text-align: right; padding-right: 0; font-variant-numeric: tabular-nums }
.empty { color: #8a918b; text-align: center }
.net { display: flex; justify-content: space-between; align-items: baseline; margin: 22px 0 14px; padding: 18px 20px; background: #173a2d; color: #fff; border-radius: 8px }
.net span { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: #d9c6a3 }
.net b { font-size: 24px; font-weight: 600 }
.words { font-size: 11.5px; color: #55605a; margin-top: 7px }
.words em { font-style: normal; font-weight: 700; color: #17251f }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 40px }
.signs div { height: 90px; border-bottom: 1px solid #c9cbc4 }
footer { margin-top: auto; padding-top: 16px; font-size: 9.5px; color: #9aa09a; text-align: center; letter-spacing: .06em }
.draft { position: absolute; top: 45%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg); font-size: 86px; font-weight: 800; letter-spacing: .12em; color: rgba(168, 134, 90, .13) }
@media print { body { background: #fff } .slip { margin: 0; page-break-after: always } .slip:last-child { page-break-after: auto } }
`;

/** Ouvre les fiches dans une fenêtre d'impression (une page A4 par employé) : « Enregistrer au format PDF » possible. */
export function printPayslips(slips: Slip[], today: string) {
  const target = window.open('', '_blank');
  if (!target) return false;
  const title = slips.length === 1 ? `Fiche de paie - ${slips[0].employee.name} - ${monthLabel(slips[0].entry.month)}` : `Fiches de paie - ${monthLabel(slips[0].entry.month)}`;
  target.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escape(title)}</title><style>${styles}</style></head><body>${slips.map((slip) => page(slip, today)).join('')}</body></html>`);
  target.document.close();
  target.focus();
  window.setTimeout(() => target.print(), 250);
  return true;
}
