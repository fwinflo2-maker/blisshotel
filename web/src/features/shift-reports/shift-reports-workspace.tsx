'use client';

import { DateInput } from '@/components/date-input';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { CalendarDays, FileText, RefreshCw, Search } from 'lucide-react';
import ShiftReportPrintDialog from './shift-report-print-dialog';
import styles from './shift-reports-workspace.module.css';
import type { ShiftReport } from './types';

type HotelInfo = { name: string; currency: string; timezone: string };

async function loadJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const data = await response.json() as { error?: string } & T;
  if (!response.ok) throw new Error(data.error ?? 'Chargement impossible.');
  return data;
}

function formatMoney(value: string, _currency: string) {
  void _currency;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF' }).format(Number(value));
}

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(new Date(value));
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export default function ShiftReportsWorkspace() {
  const [reports, setReports] = useState<ShiftReport[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [shiftType, setShiftType] = useState('');
  const [hotel, setHotel] = useState<HotelInfo>({ name: 'BLISS HÔTEL', currency: 'XAF', timezone: 'Africa/Brazzaville' });
  const [selectedReport, setSelectedReport] = useState<ShiftReport | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (nextPage = 1) => {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (shiftType) params.set('shiftType', shiftType);
      const data = await loadJson<{ reports: ShiftReport[]; total: number; page: number; hotel: HotelInfo }>(`/api/shift-reports?${params}`);
      setReports(data.reports);
      setTotal(data.total);
      setPage(data.page);
      setHotel(data.hotel);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement impossible.');
    } finally {
      setBusy(false);
    }
  }, [from, to, shiftType]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(1);
  }

  const pages = Math.max(1, Math.ceil(total / 25));
  const sum = (value: (report: ShiftReport) => string | number) => String(reports.reduce((total, report) => total + Number(value(report)), 0));
  return <section className={`sa-panel sa-table-panel ${styles.root}`}>
    <div className="sa-panel-heading">
      <div><p>Réception &amp; bar-restaurant · lecture et export</p><h2>Rapports de fin de service <small>{total}</small></h2></div>
      <button className="sa-button" type="button" disabled={busy} onClick={() => void load(page)}><RefreshCw size={14} /> Actualiser</button>
    </div>
    <form className="sa-audit-filters" onSubmit={applyFilters}>
      <label><span>Du</span><DateInput value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><span>Au</span><DateInput value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <label><span>Service</span><select value={shiftType} onChange={(event) => setShiftType(event.target.value)}><option value="">Tous</option><option value="DAY">Jour · 08 h–18 h</option><option value="NIGHT">Nuit · 18 h–08 h</option></select></label>
      <button className="sa-button primary"><Search size={14} /> Filtrer</button>
    </form>
    {error && <div className="sa-alert is-error" role="alert">{error}</div>}
    {busy && <div className="sa-loading" role="status">Chargement des rapports…</div>}
    {!busy && reports.length ? <>
      <div className={styles.totals} aria-label="Totaux des rapports affichés">
        <div><span>Encaissements affichés</span><strong>{formatMoney(sum((report) => report.summary.payments.total), hotel.currency)}</strong></div>
        <div><span>Dépenses affichées</span><strong>{formatMoney(sum((report) => report.summary.cash.totalExpenses), hotel.currency)}</strong></div>
        <div><span>Écart de caisse cumulé</span><strong>{formatMoney(sum((report) => report.summary.cash.variance), hotel.currency)}</strong></div>
        <div><span>Caisses avec écart</span><strong>{reports.filter((report) => Number(report.summary.cash.variance) !== 0).length} / {reports.length}</strong></div>
      </div>
      <ul className={styles.list}>{reports.map((report) => {
        const bar = report.summary.department === 'BAR_RESTAURANT';
        const variance = Number(report.summary.cash.variance);
        const unpaid = Number(report.summary.reservations?.unpaidTotal ?? 0);
        const agents = report.summary.salesAgents ?? [];
        return <li key={report.id} className={styles.card}>
          <div className={styles.head}>
            <span className={`${styles.badge}${bar ? ` ${styles.bar}` : report.shiftType === 'NIGHT' ? ` ${styles.night}` : ''}`}>{bar ? 'Bar' : report.shiftType === 'DAY' ? 'Jour' : 'Nuit'}</span>
            <div className={styles.title}>
              <h3>{formatDay(report.shiftDate)}</h3>
              <p>{report.user.name} · {bar ? 'Bar & restaurant' : 'Réception'} · {formatDateTime(report.startedAt, hotel.timezone)} → {formatDateTime(report.endedAt, hotel.timezone)}</p>
            </div>
            <span className={`${styles.variance}${variance < 0 ? ` ${styles.short}` : variance > 0 ? ` ${styles.over}` : ''}`}>{variance === 0 ? 'Caisse juste' : `${variance < 0 ? 'Manque' : 'Excédent'} ${formatMoney(String(Math.abs(variance)), hotel.currency)}`}</span>
            <button className="sa-button subtle" type="button" onClick={() => setSelectedReport(report)}><FileText size={14} /> Voir / PDF</button>
          </div>
          <dl className={styles.figures}>
            <div><dt>Attendu</dt><dd>{formatMoney(report.summary.cash.expectedCash, hotel.currency)}</dd></div>
            <div><dt>Compté</dt><dd>{formatMoney(report.summary.cash.countedAmount, hotel.currency)}</dd></div>
            <div><dt>Paiements</dt><dd>{formatMoney(report.summary.payments.total, hotel.currency)}<small>{report.summary.payments.count} règlement(s)</small></dd></div>
            <div><dt>Dépenses</dt><dd>{formatMoney(report.summary.cash.totalExpenses, hotel.currency)}<small>{report.expenses.length} dépense(s)</small></dd></div>
            <div><dt>Impayé (hors caisse)</dt><dd className={unpaid > 0 ? styles.due : undefined}>{formatMoney(String(unpaid), hotel.currency)}</dd></div>
          </dl>
          {agents.length > 0 && <details className={styles.agents}><summary>Commerciales · {agents.length}</summary><ul>{agents.map((entry) => <li key={entry.reference}><b>{entry.agentName}</b> · client {entry.client}</li>)}</ul></details>}
        </li>;
      })}</ul>
    </> : !busy && <div className="sa-empty"><span><CalendarDays size={18} /></span><p>Aucun rapport de fin de service pour cette période.</p></div>}
    <div className="sa-pagination"><span>Page {page} / {pages}</span><div>
      <button className="sa-button" type="button" disabled={page <= 1 || busy} onClick={() => void load(page - 1)}>Précédent</button>
      <button className="sa-button" type="button" disabled={page >= pages || busy} onClick={() => void load(page + 1)}>Suivant</button>
    </div></div>
    {selectedReport && <ShiftReportPrintDialog report={selectedReport} hotel={hotel} close={() => setSelectedReport(null)} />}
  </section>;
}
