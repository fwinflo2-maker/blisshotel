'use client';

import { DateInput } from '@/components/date-input';
import { useCallback, useEffect, useState } from 'react';
import styles from './hotel-stats.module.css';

type Stats = {
  period: { from: string; to: string; days: number };
  occupancy: { rate: number; soldNights: number; availableRoomNights: number; roomsSellable: number; roomsTotal: number };
  rates: { adr: string; revpar: string; roomRevenue: string };
  stays: { alos: number; completedStays: number; activeStays: number; cancellationRate: number; avgLeadTimeDays: number };
  revenue: { invoiced: string; invoiceCount: number; collected: string; paymentCount: number; restaurant: string; restaurantOrders: number; outstanding: string; totalRevenue: string };
  paymentsByMethod: { code: string; name: string; amount: string; count: number }[];
  series: { date: string; collected: number; invoiced: number }[];
  currency: string;
};

const money = (value: string | number, currency: string) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value));
const pct = (value: number) => `${value.toFixed(1)} %`;

export default function HotelStatsPanel({ currency: fixedCurrency }: { currency?: string }) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Stats | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async (start: string, end: string) => {
    setError('');
    try {
      const response = await fetch(`/api/stats/hotel?from=${start}&to=${end}`);
      const result = await response.json().catch(() => null) as (Stats & { error?: string }) | null;
      if (!response.ok) throw new Error(result?.error ?? 'Statistiques indisponibles.');
      setData(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Statistiques indisponibles.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(from, to); }, 0);
    return () => window.clearTimeout(timer);
  }, [from, to, load]);

  const currency = data?.currency ?? fixedCurrency ?? 'XAF';
  const maxMethod = data ? Math.max(...data.paymentsByMethod.map((row) => Number(row.amount)), 1) : 1;
  const maxSeries = data ? Math.max(...data.series.map((row) => Math.max(row.collected, row.invoiced)), 1) : 1;

  return <div className={styles.panel}>
    <div className={styles.head}>
      <div><p>INDICATEURS HÔTELIERS · KPI</p><h3>Statistiques de la période</h3></div>
      <div className={styles.period}>
        <label>Du<DateInput value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Au<DateInput value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label>
      </div>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!data && !error && <p className={styles.loading}>Calcul des indicateurs…</p>}
    {data && <>
      <div className={styles.grid}>
        <article className={styles.card}><span>Taux d’occupation</span><strong>{pct(data.occupancy.rate)}</strong><small>{data.occupancy.soldNights} nuits vendues / {data.occupancy.availableRoomNights} disponibles · {data.occupancy.roomsSellable} chambre(s) en vente</small></article>
        <article className={styles.card}><span>ADR · tarif moyen</span><strong>{money(data.rates.adr, currency)}</strong><small>par nuit vendue</small></article>
        <article className={styles.card}><span>RevPAR</span><strong>{money(data.rates.revpar, currency)}</strong><small>revenu par chambre disponible · {money(data.rates.roomRevenue, currency)} hébergement</small></article>
        <article className={styles.card}><span>Durée moyenne de séjour</span><strong>{data.stays.alos} nuit(s)</strong><small>{data.stays.completedStays} départ(s) · {data.stays.activeStays} en cours</small></article>
        <article className={styles.card}><span>Taux d’annulation</span><strong>{pct(data.stays.cancellationRate)}</strong><small>fenêtre de réservation moyenne : {data.stays.avgLeadTimeDays} j</small></article>
        <article className={styles.card}><span>Encaissé</span><strong>{money(data.revenue.collected, currency)}</strong><small>{data.revenue.paymentCount} paiement(s)</small></article>
        <article className={styles.card}><span>Facturé</span><strong>{money(data.revenue.invoiced, currency)}</strong><small>{data.revenue.invoiceCount} facture(s)</small></article>
        <article className={styles.card}><span>Bar-restaurant</span><strong>{money(data.revenue.restaurant, currency)}</strong><small>{data.revenue.restaurantOrders} commande(s)</small></article>
        <article className={styles.card}><span>Créances ouvertes</span><strong>{money(data.revenue.outstanding, currency)}</strong><small>soldes folios non réglés</small></article>
        <article className={styles.card}><span>Revenu total estimé</span><strong>{money(data.revenue.totalRevenue, currency)}</strong><small>hébergement + bar-restaurant</small></article>
      </div>
      <div className={styles.section}>
        <h4>Encaissements et facturation par jour</h4>
        <p className={styles.hint}>Les barres bleues = encaissé, gris = facturé. Survolez pour comparer.</p>
        <div className={styles.chart} role="img" aria-label="Graphique quotidien encaissé et facturé">
          {data.series.map((row) => <div key={row.date} className={styles.chartCol} title={`${row.date} · Encaissé ${money(row.collected, currency)} · Facturé ${money(row.invoiced, currency)}`}>
            <div className={styles.chartBar} style={{ height: `${(row.invoiced / maxSeries) * 100}%` }} />
            <div className={`${styles.chartBar} ${styles.chartBarCollected}`} style={{ height: `${(row.collected / maxSeries) * 100}%` }} />
          </div>)}
        </div>
        <div className={styles.chartLegend}><span><i style={{ background: '#9db9d4' }} />Facturé</span><span><i style={{ background: '#2f6da3' }} />Encaissé</span></div>
      </div>
      <div className={styles.section}>
        <h4>Mix des moyens de paiement</h4>
        {data.paymentsByMethod.length ? <div className={styles.mix}>
          {data.paymentsByMethod.map((row) => <div key={row.code} className={styles.mixRow}>
            <span>{row.name}</span>
            <span className={styles.mixBar}><span className={styles.mixFill} style={{ width: `${(Number(row.amount) / maxMethod) * 100}%` }} /></span>
            <b>{money(row.amount, currency)} · {row.count}</b>
          </div>)}
        </div> : <p className={styles.hint}>Aucun encaissement sur la période.</p>}
      </div>
    </>}
  </div>;
}
