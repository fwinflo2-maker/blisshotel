'use client';

import { useMemo, useState, type ReactNode } from 'react';
import type { Anomaly } from './domain.ts';
import {
  BOSS_HIGHLIGHT_PCT, bonusRows, bossRows, cashierFinance, commissionSummary, expenseLines, financeTotals, hiddenSentence, majorPoints, money,
  pctText, pickExamples, reportControls, reportLines, roomTimelines, staySentence, statusSummaries, underpaidCheckouts,
  type AuditInput,
} from './derived.ts';
import s from './whatsapp-cash-audit.module.css';

type Mode = 'screen' | 'print';

const dateShort = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const gapText = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${money(value)}`);

function Section({ n, title, intro, children }: { n: string; title: string; intro: string; children: ReactNode }) {
  return <section className={s.panel}>
    <p className={s.eyebrow}>{n}</p>
    <h2>{title}</h2>
    <p className={s.intro}>{intro}</p>
    {children}
  </section>;
}

function Table({ head, children, foot, num = [] }: { head: string[]; children: ReactNode; foot?: ReactNode; num?: number[] }) {
  return <div className={s.tableWrap}><table className={s.table}>
    <thead><tr>{head.map((h, i) => <th key={h} className={num.includes(i) ? s.num : undefined}>{h}</th>)}</tr></thead>
    <tbody>{children}</tbody>
    {foot && <tfoot>{foot}</tfoot>}
  </table></div>;
}

const Kpi = ({ label, value, hint, alert }: { label: string; value: string; hint?: string; alert?: boolean }) =>
  <div className={`${s.kpi} ${alert ? s.kpiAlert : ''}`}><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>;

const Empty = ({ children }: { children: string }) => <p className={s.empty}>{children}</p>;

export default function AuditReportView({ data, mode }: { data: AuditInput; mode: Mode }) {
  const print = mode === 'print';
  const [annex, setAnnex] = useState<'A' | 'B' | 'C'>('A');
  const [cashierFilter, setCashierFilter] = useState('');
  const [guideOpen, setGuideOpen] = useState(true);
  const t = data.totals;
  const finance = useMemo(() => financeTotals(data.reports), [data.reports]);
  const cashiers = useMemo(() => cashierFinance(data), [data]);
  const controls = useMemo(() => reportControls(data.reports), [data.reports]);
  const boss = useMemo(() => bossRows(data.reports), [data.reports]);
  const commissions = useMemo(() => commissionSummary(data), [data]);
  const bonuses = useMemo(() => bonusRows(data), [data]);
  const examples = useMemo(() => pickExamples(data), [data]);
  const points = useMemo(() => majorPoints(data), [data]);
  const summaries = useMemo(() => statusSummaries(data.stays), [data.stays]);
  const timelines = useMemo(() => roomTimelines(data), [data]);
  const lines = useMemo(() => reportLines(data.reports), [data.reports]);
  const expenses = useMemo(() => expenseLines(data.reports), [data.reports]);
  const reportById = useMemo(() => new Map(data.reports.map((r) => [r.id, r])), [data.reports]);

  const doubleArrivals = data.anomalies.filter((a) => a.code === 'DOUBLE_ARRIVEE');
  const shownArrivals = doubleArrivals.filter((a) => print || !cashierFilter || a.cashier === cashierFilter || a.previousCashier === cashierFilter);
  const orphanPayments = data.anomalies.filter((a) => a.code === 'PAIEMENT_SANS_SEJOUR');
  const unpaidTotal = t.balanceCheckout + t.balanceWithoutCheckout + t.balanceInProgress;
  const arrivalPrices = (a: Anomaly) => {
    const stay = data.stays.find((x) => x.room === a.room && x.endReport === a.reportId && x.status === 'SANS_CHECKOUT');
    const next = reportById.get(a.reportId)?.checkIns.find((c) => c.room === a.room)?.price ?? null;
    return { first: stay?.price ?? null, second: next, paid: stay?.paid ?? null };
  };
  const stayRows = (status: 'EN_COURS' | 'SANS_CHECKOUT') => data.stays.filter((x) => x.status === status).sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0));
  const cashierNames = [...new Set(doubleArrivals.flatMap((a) => [a.cashier, a.previousCashier ?? '']).filter(Boolean))];

  return <div className={`${s.root} ${print ? s.print : ''}`}>
    {/* 1. Synthèse */}
    <Section n="1 · Synthèse" title="Synthèse de l’audit" intro="Ce que disent les rapports de caisse analysés : les montants encaissés, sortis et versés, puis les ruptures du cycle d’arrivée et de départ des chambres.">
      <div className={s.kpis}>
        <Kpi label="Période" value={`${dateShort(data.period.from)} → ${dateShort(data.period.to)}`} />
        <Kpi label="Rapports analysés" value={String(t.reports)} />
        <Kpi label="Recettes encaissées" value={money(finance.revenue)} hint={`Paiements listés : ${money(finance.paymentsListed)}`} />
        <Kpi label="Dépenses" value={money(finance.expenses)} />
        <Kpi label="Versements déclarés" value={money(finance.declaredDeposits)} />
        <Kpi label="Versement attendu" value={money(finance.expectedDeposits)} hint="Recette − dépenses" />
        <Kpi label="Sorties pour le boss" value={money(finance.boss)} hint={`${pctText(finance.bossPctOfRevenue)} de la recette`} alert={finance.boss > 0} />
        <Kpi label="Commissions" value={money(finance.commissions)} hint={`${pctText(finance.commissionPctOfRevenue)} de la recette`} />
        <Kpi label="Bonus" value={money(finance.bonuses)} />
        <Kpi label="Doubles check-in" value={String(t.doubleArrivals)} alert={t.doubleArrivals > 0} />
        <Kpi label="Doubles check-out" value={String(t.doubleDepartures)} alert={t.doubleDepartures > 0} />
        <Kpi label="Reste à payer" value={money(unpaidTotal)} hint={t.hiddenStays ? `+ séjours cachés : ${money(t.hiddenBalanceMin)} à ${money(t.hiddenBalanceMax)}` : undefined} alert={unpaidTotal > 0} />
      </div>
      <h3>Points majeurs</h3>
      {points.length ? <ul className={s.points}>{points.map((p) => <li key={p.text} className={s[p.level]}>{p.text}</li>)}</ul> : <Empty>Aucun point majeur dans cette période.</Empty>}
      <p className={`${s.notice} ${s.warn}`}>Ces écarts sont des pistes à vérifier dans les séjours enregistrés. Un départ non saisi produit la même séquence qu’une dissimulation.</p>
    </Section>

    {/* 2. Comment lire */}
    <section className={s.panel}>
      <details className={s.details} open={print || guideOpen} onToggle={(event) => { if (!print) setGuideOpen(event.currentTarget.open); }}>
        <summary><p className={s.eyebrow}>2 · Mode d’emploi</p><h2>Comment lire cet audit</h2></summary>
        <p className={s.intro}>Les définitions utilisées par l’hôtel, puis trois exemples pris dans les données analysées.</p>
        <Table head={['Terme', 'Définition']}>
          {[
            ['Vente de chambre', 'Un check-in + un check-out + le paiement des nuits.'],
            ['Séjour', 'Un check-in ouvre un séjour. Le client est en séjour tant qu’aucun check-out n’est déclaré.'],
            ['Second check-in sans check-out', 'Il ouvre un nouveau séjour. Le séjour précédent s’arrête à cette date sans check-out : c’est une anomalie. Ses nuits sont dues jusqu’au nouveau check-in.'],
            ['Second check-out sans check-in', 'Il révèle un séjour caché : un client a occupé la chambre sans que son arrivée soit déclarée. Il est valorisé au dernier prix connu de la chambre, entre 1 nuit et toutes les nuits entre les deux check-out, moins les paiements de la chambre dans l’intervalle.'],
            ['Paiement', 'Il appartient au séjour en cours au moment où il est encaissé. Payer après son arrivée n’est pas un écart. Un paiement hors de tout séjour est signalé.'],
            ['Nuits dues', 'Jours entre le check-in et la fin du séjour (check-out, check-in suivant, ou dernier rapport pour un client encore en chambre), au minimum 1, multipliés par le prix annoncé au check-in.'],
            ['Reste à payer', 'Dû − payé, séjour par séjour. Un séjour payé d’avance ne compense jamais la dette d’un autre séjour.'],
            ['Recette encaissée', 'Champ « Recette » du rapport. S’il manque : somme des paiements listés.'],
            ['Versement attendu', 'Recette − dépenses du même rapport, à comparer au versement déclaré.'],
            ['Sortie boss', 'Dépense notée « (…) » sans libellé : par convention, une sortie d’argent pour le compte du boss. Ce n’est pas une faute du caissier, mais chaque sortie doit être confirmée par le boss.'],
            ['Commission', 'Dépense dont le libellé contient « commission ». Elle rémunère un apporteur de client, jamais nommé.'],
            ['Bonus', 'Dépense dont le libellé contient « bonus » ou « prime ». Elle rémunère un caissier, dont le nom figure dans le libellé.'],
          ].map(([term, def]) => <tr key={term}><td><strong>{term}</strong></td><td>{def}</td></tr>)}
        </Table>
        <h3>Trois exemples tirés de ces données</h3>
        <div className={s.examples}>
          <div className={s.example}><b>Une vente complète</b>{examples.completeSale ? <>Chambre {examples.completeSale.room}. {staySentence(examples.completeSale)} Le séjour a un check-in, un check-out et le paiement des nuits : c’est une vente de chambre.</> : 'Aucun séjour clos par un check-out dans cette période.'}</div>
          <div className={s.example}><b>Un double check-in</b>{examples.doubleCheckIn ? <>Chambre {examples.doubleCheckIn.room}. {staySentence(examples.doubleCheckIn)} Le séjour est arrêté par l’arrivée suivante : ses nuits sont dues jusqu’à cette date et le reste est suivi séparément.</> : 'Aucun séjour arrêté par un second check-in avec un reste à payer.'}</div>
          <div className={s.example}><b>Un double check-out</b>{examples.doubleCheckOut ? <>Chambre {examples.doubleCheckOut.room}. {hiddenSentence(examples.doubleCheckOut)} Deux départs de suite sans arrivée entre les deux : un client a pu occuper la chambre sans être déclaré, ou un départ n’a pas été saisi.</> : 'Aucun double check-out dans cette période.'}</div>
        </div>
      </details>
    </section>

    {/* 3. Encaissements */}
    <Section n="3 · Encaissements" title="Encaissements, dépenses et versements" intro="Pour chaque caissier, les montants déclarés dans ses rapports, puis chaque rapport dont la recette, les paiements ou le versement ne concordent pas.">
      <Table head={['Caissier', 'Rapports', 'Recettes', 'Dépenses', 'Versements', 'Écart de versement', 'Commissions', 'Bonus', 'Doubles CI', 'Doubles CO']} num={[1, 2, 3, 4, 5, 6, 7, 8, 9]}>
        {cashiers.map((c) => <tr key={c.cashier} className={c.depositGap !== 0 ? s.hot : undefined}>
          <td><strong>{c.cashier}</strong></td><td className={s.num}>{c.reports}</td><td className={s.num}>{money(c.revenue)}</td><td className={s.num}>{money(c.expenses)}</td>
          <td className={s.num}>{money(c.declaredDeposits)}</td><td className={s.num}>{gapText(c.depositGap)}</td><td className={s.num}>{money(c.commissions)}</td><td className={s.num}>{money(c.bonuses)}</td>
          <td className={s.num}>{c.doubleArrivals}</td><td className={s.num}>{c.doubleDepartures}</td>
        </tr>)}
      </Table>
      <h3>Rapports dont les chiffres ne concordent pas</h3>
      {controls.length ? <Table head={['Service', 'Caissier', 'Contrôle', 'Déclaré', 'Attendu', 'Écart', 'Lecture']} num={[3, 4, 5]}>
        {controls.map((c, i) => <tr key={`${c.reportId}-${c.kind}-${i}`}>
          <td>{c.service}</td><td>{c.cashier}</td>
          <td>{c.kind === 'VERSEMENT_DIFFERENT' ? 'Versement ≠ recette − dépenses' : c.kind === 'RECETTE_DIFFERENTE' ? 'Recette ≠ paiements' : 'Recette non déclarée'}</td>
          <td className={s.num}>{money(c.declared)}</td><td className={s.num}>{money(c.expected)}</td><td className={s.num}><strong>{gapText(c.gap)}</strong></td><td>{c.reading}</td>
        </tr>)}
      </Table> : <Empty>Tous les rapports concordent.</Empty>}
    </Section>

    {/* 4. Sorties boss */}
    <Section n="4 · Sorties pour le boss" title="Sorties d’argent « (…) » pour le boss" intro="Une dépense écrite « (…) », sans libellé, est par convention une sortie d’argent pour le compte du boss. Elle n’est pas une faute du caissier : elle doit être confirmée par le boss.">
      <div className={s.kpis}>
        <Kpi label="Total des sorties boss" value={money(finance.boss)} hint={`${boss.length} ligne(s)`} alert />
        <Kpi label="Part de la recette totale" value={pctText(finance.bossPctOfRevenue)} />
        <Kpi label="Part des dépenses" value={pctText(finance.bossPctOfExpenses)} />
        <Kpi label="Dépenses hors sorties boss" value={money(finance.expensesWithoutBoss)} hint={`Exploitation seule : ${money(finance.operatingExpenses)}`} />
        <Kpi label="Versements sans sorties boss" value={money(finance.depositsWithoutBoss)} hint="Versements déclarés + sorties boss" />
      </div>
      <h3>Une ligne par sortie</h3>
      {boss.length ? <Table head={['Service', 'Caissier', 'Recette du service', 'Sortie', '% de la recette du service', 'Versement déclaré', 'Lecture']} num={[2, 3, 4, 5]}>
        {boss.map((b) => <tr key={b.reportId} className={b.highlight ? s.hot : undefined}>
          <td>{b.service}</td><td>{b.cashier}</td><td className={s.num}>{money(b.serviceRevenue)}</td><td className={s.num}><strong>{money(b.amount)}</strong></td>
          <td className={s.num}><strong>{pctText(b.pctOfServiceRevenue)}</strong></td><td className={s.num}>{money(b.declaredDeposit)}</td><td>{b.reading}</td>
        </tr>)}
      </Table> : <Empty>Aucune sortie « (…) » dans cette période.</Empty>}
      <p className={s.note}>Les lignes surlignées représentent {BOSS_HIGHLIGHT_PCT} % ou plus de la recette de leur service.</p>
      <h3>Par caissier</h3>
      <Table head={['Caissier', 'Recette encaissée', 'Sorties boss', '% de sa recette', 'Commissions', '% de sa recette']} num={[1, 2, 3, 4, 5]}>
        {cashiers.map((c) => <tr key={c.cashier}><td><strong>{c.cashier}</strong></td><td className={s.num}>{money(c.revenue)}</td><td className={s.num}>{money(c.boss)}</td><td className={s.num}>{pctText(c.bossPctOfRevenue)}</td><td className={s.num}>{money(c.commissions)}</td><td className={s.num}>{pctText(c.commissionPctOfRevenue)}</td></tr>)}
      </Table>
      <p className={s.notice}>Recommandation : faire confirmer chaque sortie par le boss, et écrire « Boss : objet » au lieu de « (…) ».</p>
    </Section>

    {/* 5. Commissions */}
    <Section n="5 · Commissions" title="Commissions versées aux apporteurs" intro="Les dépenses « commission » : leur poids dans la recette et dans le prix d’une nuit, puis chaque commission avec ce qu’elle appelle comme vérification.">
      <div className={s.kpis}>
        <Kpi label="Total des commissions" value={money(commissions.total)} hint={`${commissions.rows.length} ligne(s)`} />
        <Kpi label="Part de la recette totale" value={pctText(commissions.pctOfRevenue)} />
        <Kpi label="Moyenne du prix d’une nuit" value={pctText(commissions.averagePctOfNight)} hint="Commission ÷ chambres citées, rapportée au prix de référence de chaque chambre" />
      </div>
      {commissions.rows.length ? <>
        <h3>Une ligne par commission</h3>
        <Table head={['Service', 'Caissier', 'Chambres', 'Libellé', 'Montant', '% recette du service', '% prix de la nuit', 'Observation']} num={[4, 5, 6]}>
          {commissions.rows.map((c, i) => <tr key={`${c.reportId}-${i}`} className={c.notes.some((n) => n.includes('second check-in')) ? s.hot : undefined}>
            <td>{c.service}</td><td>{c.cashier}</td>
            <td>{c.rooms.length ? c.rooms.join(', ') : '—'}{c.roomsInferred && c.rooms.length > 0 && <small> (chambres en check-in ce service)</small>}</td>
            <td>{c.label || '—'}</td><td className={s.num}><strong>{money(c.amount)}</strong></td><td className={s.num}>{pctText(c.pctOfServiceRevenue)}</td><td className={s.num}>{pctText(c.pctOfNight)}</td>
            <td>{c.notes.length ? c.notes.map((n) => <span key={n} className={`${s.tag} ${s.tagWarn}`}>{n}</span>) : '—'}</td>
          </tr>)}
        </Table>
        <p className={s.note}>Bénéficiaire : {commissions.beneficiaryNeverNamed ? 'jamais nommé dans les rapports, pour aucune commission.' : '—'}{Object.keys(commissions.repeatedRooms).length > 0 && ` Chambres commissionnées plusieurs fois : ${Object.entries(commissions.repeatedRooms).map(([room, count]) => `${room} (${count})`).join(', ')}.`}</p>
      </> : <Empty>Aucune commission dans cette période.</Empty>}
    </Section>

    {/* 6. Bonus */}
    <Section n="6 · Bonus" title="Bonus versés aux caissiers" intro="Les dépenses « bonus » ou « prime » : qui les a inscrites, qui les reçoit, et ce qu’il faut vérifier.">
      {bonuses.length ? <Table head={['Service', 'Inscrit par', 'Bénéficiaire', 'Chambres', 'Montant', 'Observation']} num={[4]}>
        {bonuses.map((b, i) => <tr key={`${b.reportId}-${i}`}>
          <td>{b.service}</td><td>{b.writtenBy}</td><td>{b.beneficiary ?? 'non reconnu'}</td><td>{b.rooms.join(', ') || '—'}</td><td className={s.num}><strong>{money(b.amount)}</strong></td>
          <td>{b.notes.length ? b.notes.map((n) => <span key={n} className={`${s.tag} ${s.tagWarn}`}>{n}</span>) : '—'}</td>
        </tr>)}
      </Table> : <Empty>Aucun bonus dans cette période.</Empty>}
    </Section>

    {/* 7. Doubles check-in */}
    <Section n="7 · Doubles check-in" title="Doubles check-in" intro="Une chambre reçoit un second check-in alors que le premier client n’a pas de check-out déclaré. Le premier séjour est arrêté à cette date.">
      {!print && cashierNames.length > 1 && <div className={s.filters}><label htmlFor="ci-filter">Caissier</label>
        <select id="ci-filter" value={cashierFilter} onChange={(e) => setCashierFilter(e.target.value)}><option value="">Tous</option>{cashierNames.map((n) => <option key={n} value={n}>{n}</option>)}</select></div>}
      {shownArrivals.length ? <Table head={['Chambre', '1er check-in', '2e check-in', 'Prix annoncés', 'Payé entre les deux']} num={[4]}>
        {shownArrivals.map((a, i) => {
          const p = arrivalPrices(a);
          return <tr key={`${a.reportId}-${a.room}-${i}`}>
            <td><strong>{a.room}</strong></td><td>{a.previousDate} · {a.previousCashier}</td><td>{a.date} · {a.cashier}</td>
            <td>{money(p.first)} puis {money(p.second)}</td><td className={s.num}>{money(p.paid)}</td>
          </tr>;
        })}
      </Table> : <Empty>Aucun double check-in.</Empty>}
    </Section>

    {/* 8. Doubles check-out */}
    <Section n="8 · Doubles check-out" title="Doubles check-out et séjours cachés" intro="Deux départs de suite sans arrivée entre les deux. Un client a pu occuper la chambre sans être déclaré ; le montant va de 1 nuit à toutes les nuits entre les deux départs.">
      {data.hiddenStays.length ? <Table head={['Chambre', '1er check-out', '2e check-out', 'Prix de référence', 'Nuits', 'Payé', 'Reste']} num={[3, 5]}
        foot={<tr><td colSpan={5}>Total ({data.hiddenStays.length} séjours cachés)</td><td className={s.num}>{money(data.hiddenStays.reduce((x, h) => x + h.paid, 0))}</td><td>{money(t.hiddenBalanceMin)} à {money(t.hiddenBalanceMax)}</td></tr>}>
        {data.hiddenStays.map((h, i) => <tr key={`${h.room}-${i}`}>
          <td><strong>{h.room}</strong></td><td>{h.firstCheckoutDate} · {h.firstCashier}</td><td>{h.secondCheckoutDate} · {h.secondCashier}</td>
          <td className={s.num}>{money(h.referencePrice)}</td><td>{h.nightsMin === h.nightsMax ? h.nightsMax : `${h.nightsMin} à ${h.nightsMax}`}</td><td className={s.num}>{money(h.paid)}</td>
          <td>{h.balanceMin === null || h.balanceMax === null ? '—' : `${money(h.balanceMin)} à ${money(h.balanceMax)}`}</td>
        </tr>)}
      </Table> : <Empty>Aucun double check-out.</Empty>}
    </Section>

    {/* 9. Registre des séjours */}
    <Section n="9 · Registre des séjours" title="Registre des séjours et reste à payer" intro="Chaque vente de chambre reconstituée, avec ce qui est dû, payé et resté impayé. Un séjour payé d’avance ne compense jamais la dette d’un autre séjour.">
      <Table head={['Statut', 'Séjours', 'Dû', 'Payé', 'Reste à payer']} num={[1, 2, 3, 4]}
        foot={<tr><td>Total</td><td className={s.num}>{t.stays}</td><td className={s.num}>{money(t.due)}</td><td className={s.num}>{money(t.paid)}</td><td className={s.num}>{money(unpaidTotal)}</td></tr>}>
        {summaries.map((x) => <tr key={x.status}><td><strong>{x.status === 'CHECKOUT' ? 'Clos par un check-out' : x.status === 'SANS_CHECKOUT' ? 'Arrêtés sans check-out' : 'Clients encore en chambre'}</strong></td>
          <td className={s.num}>{x.stays}</td><td className={s.num}>{money(x.due)}</td><td className={s.num}>{money(x.paid)}</td><td className={s.num}>{money(x.balance)}</td></tr>)}
      </Table>
      <p className={s.note}>Avances : {money(t.paidInAdvance)} payés d’avance sur certains séjours. Elles ne compensent rien sur les autres séjours.</p>

      <h3>A · Clients encore en chambre (à encaisser au départ)</h3>
      {stayRows('EN_COURS').length ? <Table head={['Chambre', 'Check-in', 'Prix × nuits', 'Dû', 'Payé', 'Reste']} num={[2, 3, 4, 5]}>
        {stayRows('EN_COURS').map((x, i) => <tr key={`${x.room}-${i}`}><td><strong>{x.room}</strong></td><td>{x.checkInDate} · {x.cashier}</td><td className={s.num}>{money(x.price)} × {x.nights}</td><td className={s.num}>{money(x.due)}</td><td className={s.num}>{money(x.paid)}</td><td className={s.num}>{money(x.balance)}</td></tr>)}
      </Table> : <Empty>Aucun client encore en chambre.</Empty>}

      <h3>B · Séjours arrêtés sans check-out (écart prioritaire)</h3>
      {stayRows('SANS_CHECKOUT').length ? <Table head={['Chambre', 'Check-in', 'Check-in suivant', 'Prix × nuits', 'Dû', 'Payé', 'Reste']} num={[3, 4, 5, 6]}>
        {stayRows('SANS_CHECKOUT').map((x, i) => <tr key={`${x.room}-${i}`} className={(x.balance ?? 0) > 0 ? s.hot : undefined}><td><strong>{x.room}</strong></td><td>{x.checkInDate} · {x.cashier}</td><td>{x.endDate}</td>
          <td className={s.num}>{money(x.price)} × {x.nights}</td><td className={s.num}>{money(x.due)}</td><td className={s.num}>{money(x.paid)}</td><td className={s.num}><strong>{money(x.balance)}</strong></td></tr>)}
      </Table> : <Empty>Aucun séjour arrêté sans check-out.</Empty>}

      <h3>C · Séjours clos par un check-out mais sous-payés</h3>
      {underpaidCheckouts(data.stays).length ? <Table head={['Chambre', 'Check-in', 'Check-out', 'Prix × nuits', 'Dû', 'Payé', 'Reste']} num={[3, 4, 5, 6]}>
        {underpaidCheckouts(data.stays).map((x, i) => <tr key={`${x.room}-${i}`}><td><strong>{x.room}</strong></td><td>{x.checkInDate} · {x.cashier}</td><td>{x.endDate}</td>
          <td className={s.num}>{money(x.price)} × {x.nights}</td><td className={s.num}>{money(x.due)}</td><td className={s.num}>{money(x.paid)}</td><td className={s.num}><strong>{money(x.balance)}</strong></td></tr>)}
      </Table> : <Empty>Aucun séjour clos sous-payé.</Empty>}

      <h3>Paiements sans séjour</h3>
      {orphanPayments.length ? <Table head={['Chambre', 'Service', 'Caissier', 'Montant']} num={[3]}
        foot={<tr><td colSpan={3}>Total ({orphanPayments.length} paiements)</td><td className={s.num}>{money(orphanPayments.reduce((x, a) => x + (a.amount ?? 0), 0))}</td></tr>}>
        {orphanPayments.map((a, i) => <tr key={`${a.reportId}-${a.room}-${i}`}><td><strong>{a.room}</strong></td><td>{a.date}</td><td>{a.cashier}</td><td className={s.num}>{money(a.amount ?? null)}</td></tr>)}
      </Table> : <Empty>Aucun paiement hors séjour.</Empty>}
      {data.openRooms.length > 0 && <p className={s.note}>Chambres sans départ en fin de période : {data.openRooms.length} ({data.openRooms.join(', ')}).</p>}
    </Section>

    {/* 10. Annexes */}
    <Section n="10 · Annexes" title="Annexes" intro="Le détail complet : les rapports un par un, toutes les dépenses, puis la chronologie de chaque chambre.">
      {!print && <div className={s.tabs} role="tablist">
        {(['A', 'B', 'C'] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={annex === k} className={`${s.tab} ${annex === k ? s.tabActive : ''}`} onClick={() => setAnnex(k)}>
          {k === 'A' ? 'A · Rapports' : k === 'B' ? 'B · Dépenses' : 'C · Chronologie des chambres'}</button>)}
      </div>}

      {(print || annex === 'A') && <>
        {print && <h3>Annexe A · Les rapports de caisse un par un</h3>}
        <Table head={['N°', 'Service', 'Caissier', 'CI', 'CO', 'Paiements listés', 'Recette', 'Dépenses', 'dont boss', 'dont comm. + bonus', 'Versement', 'Attendu', 'Écart', 'Occ.']} num={[3, 4, 5, 6, 7, 8, 9, 10, 11, 12]}>
          {lines.map((l) => <tr key={l.report.id} className={l.hasGap ? s.hot : undefined}>
            <td>{l.report.seq}</td><td>{l.service}</td><td>{l.report.cashier}</td><td className={s.num}>{l.checkIns}</td><td className={s.num}>{l.checkOuts}</td>
            <td className={s.num}>{money(l.paymentsListed)}</td><td className={s.num}>{money(l.revenue)}</td><td className={s.num}>{money(l.expenses)}</td><td className={s.num}>{money(l.boss)}</td>
            <td className={s.num}>{money(l.commissionsAndBonuses)}</td><td className={s.num}>{money(l.declaredDeposit)}</td><td className={s.num}>{money(l.expectedDeposit)}</td>
            <td className={s.num}>{gapText(l.gap)}</td><td className={s.num}>{l.report.occupancy ?? '—'}</td>
          </tr>)}
        </Table>
      </>}

      {(print || annex === 'B') && <>
        {print && <h3>Annexe B · Toutes les dépenses</h3>}
        {expenses.length ? <Table head={['Service', 'Caissier', 'Libellé', 'Chambres', 'Montant', 'Catégorie']} num={[4]}>
          {expenses.map((e, i) => <tr key={`${e.service}-${i}`}><td>{e.service}</td><td>{e.cashier}</td><td>{e.label}</td><td>{e.rooms.join(', ') || '—'}</td><td className={s.num}>{money(e.amount)}</td><td>{e.categoryLabel}</td></tr>)}
        </Table> : <Empty>Aucune dépense.</Empty>}
      </>}

      {(print || annex === 'C') && <>
        {print && <h3>Annexe C · Chronologie chambre par chambre</h3>}
        <p className={s.note}>Événements dans l’ordre réel des services. ⚠ marque un second check-in ou un second check-out de suite.</p>
        {timelines.map((room) => <div key={room.room} className={s.roomBlock}>
          <h3>Chambre {room.room}</h3>
          {room.events.length > 0 && <ul className={s.timeline}>{room.events.map((e, i) => <li key={`${e.seq}-${e.kind}-${i}`} className={e.warning ? s.flag : undefined}>
            <span>{e.service}</span><span>{e.cashier}</span><span>{e.warning ? '⚠ ' : ''}{e.text}</span></li>)}</ul>}
          {(room.stays.length > 0 || room.hiddenStays.length > 0 || room.orphanPayments.length > 0) && <div className={s.results}>
            {room.stays.map((x, i) => <p key={`s${i}`}>{x.sentence}</p>)}
            {room.hiddenStays.map((x, i) => <p key={`h${i}`}>{x.sentence}</p>)}
            {room.orphanPayments.map((x, i) => <p key={`o${i}`}>Paiement sans séjour : {money(x.amount)} le {x.service} ({x.cashier}).</p>)}
          </div>}
        </div>)}
      </>}
    </Section>
  </div>;
}
