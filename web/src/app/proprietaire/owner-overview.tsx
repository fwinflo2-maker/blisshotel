'use client';

import { DateInput } from '@/components/date-input';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Activity, AlertTriangle, BedDouble, CalendarDays, CircleDollarSign, FileText, History, Landmark, LayoutDashboard, LogIn, LogOut, Printer, RefreshCw, ScrollText, TrendingDown, TrendingUp, Users, Utensils, Wallet } from 'lucide-react';
import SalesAgentsPanel from '@/features/sales-agents/sales-agents-panel';
import styles from './owner-overview.module.css';
import { RevenueTrendChart } from '@/components/dashboard-charts';
import ReceptionistPerformance from '@/features/reception-performance/receptionist-performance';
import type { PerformanceGranularity, ReceptionistPerformance as ReceptionistPerformanceData } from '@/features/reception-performance/domain';
import BusinessActivityExplorer from '@/components/business-activity-explorer';
import ShiftReportPrintDialog from '@/features/shift-reports/shift-report-print-dialog';
import OwnerReportsPrintDialog from './owner-reports-print-dialog';
import OwnerRoomRates from './owner-room-rates';
import BonusPayoutButton from '@/components/bonus-payout-button';
import HotelStatsPanel from '@/features/stats/hotel-stats';
import type { ShiftReport } from '@/features/shift-reports/types';

type Overview = {
  hotel: { name: string; currency: string; timezone: string };
  period: { from: string; to: string; previousFrom: string; previousTo: string };
  finance: { invoiced: string; invoiceCount: number; collected: string; paymentCount: number; outstanding: string; debtors: number; expenses: string; expenseCount: number; expenseBreakdown: { type: string; amount: string; count: number }[]; previousInvoiced: string; previousCollected: string; estimatedOperatingResult: string | null };
  commissions: { total: string; count: number; byReceptionist: { name: string; amount: string }[] };
  commissionRecipients: { id: string; receptionist: string; beneficiaryName: string; phone: string | null; reservation: string; amount: string; createdAt: string }[];
  bonuses: { total: string; paid: string; balance: string; count: number; byReceptionist: { id: string; name: string; earned: string; paid: string; balance: string; count: number }[] };
  bonusBalances: { id: string; name: string; earned: string; paid: string; balance: string; count: number }[];
  rooms: { total: number; occupied: number; available: number; reserved: number; dirty: number; outOfService: number; maintenance: number; occupancyRate: number };
  operations: { arrivals: number; departures: number; pendingReservations: number; confirmedReservations: number; cancelledReservations: number; activeStays: number; turnover: { checkInsDone: number; checkInsPending: number; checkOutsDone: number; checkOutsPending: number } };
  restaurant: { orderAmount: string; paidAmount: string; breakfastAssociations: { count: number; amount: string }; lodged: { orders: number; amount: string; paidAmount: string }; nonLodged: { orders: number; amount: string; paidAmount: string }; salesByServer: { name: string; orders: number; served: number; sales: string; collected: string }[]; pending: number; confirmed: number; preparing: number; ready: number; served: number; rejected: number; orders: number; note: string; recentOrders: { id: string; number: string; status: string; totalAmount: string; createdAt: string; guestName: string; createdByName: string; paidAt: string | null; paidByName: string | null; paymentMethod: { name: string } | null; room: { number: string } | null }[] };
  cash: { closedSessions: number; variance: string; discrepancies: { id: string; amount: string; closedAt: string | null; operator: string }[] };
  debts: { reference: string; client: string; room: string | null; billed: string; paid: string; balance: string }[];
  unpaidCheckouts: { id: string; reference: string; client: string; room: string | null; checkedOutAt: string; receptionist: string; justification: string; balance: string }[];
  staff: { activeAccounts: number; recentAccounts: { id: string; name: string; role: string; active: boolean; lastLoginAt: string | null }[] };
  audit: { id: string; actor: string; action: string; result: string; targetId: string | null; createdAt: string }[];
  alerts: { type: string; label: string }[];
  availability: Record<string, string>;
  trends: { period: string; invoiced: number; reservations: number; lodging: number; restaurant: number }[];
  trendMode: 'day' | 'week' | 'month' | 'year';
  restaurantStock: { id: string; name: string; active: boolean; quantity: string | null; unit: string | null; alertAt: string | null; lastCount: { by: string; at: string } | null }[];
  receptionistPerformance: ReceptionistPerformanceData;
  shiftReports: ShiftReport[];
  salesAgentDays: { date: string; entries: NonNullable<ShiftReport['summary']['salesAgents']> }[];
};

type PlatformOverview = {
  counts: {
    users: number;
    activeUsers: number;
    suspendedUsers: number;
    owners: number;
    hotelAdmins: number;
    managers: number;
    receptionists: number;
    otherStaff: number;
    newUsersThisWeek: number;
    activeSessions: number;
  };
  security: { failedLogins24h: number; lockedAccounts: number };
  services: { database: string };
};

type Tab = 'overview' | 'finance' | 'team' | 'restaurant' | 'salesAgents' | 'ledger';

const TABS: { key: Tab; label: string; icon: typeof Activity }[] = [
  { key: 'overview', label: 'Vue d’ensemble', icon: LayoutDashboard },
  { key: 'finance', label: 'Finances', icon: Landmark },
  { key: 'team', label: 'Équipe', icon: Users },
  { key: 'restaurant', label: 'Bar-restaurant', icon: Utensils },
  { key: 'salesAgents', label: 'Commerciales', icon: Users },
  { key: 'ledger', label: 'Registre', icon: ScrollText },
];

const PRESETS: [string, string][] = [['today', 'Aujourd’hui'], ['yesterday', 'Hier'], ['week', '7 jours'], ['month', 'Ce mois'], ['quarter', 'Trimestre'], ['year', 'Année']];

const todayKey = (timezone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return `${parts.find((item) => item.type === 'year')?.value}-${parts.find((item) => item.type === 'month')?.value}-${parts.find((item) => item.type === 'day')?.value}`;
};
const shift = (key: string, amount: number) => { const date = new Date(`${key}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10); };
const money = (amount: string | number, _currency: string) => {
  void _currency;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(Number(amount) || 0);
};
const dateTime = (value: string, timezone: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value));
const longDate = (timezone: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(new Date());
const shortDay = (key: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`));
const greeting = (timezone: string) => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: timezone }).format(new Date()));
  return hour >= 18 || hour < 4 ? 'Bonsoir' : 'Bonjour';
};

function Delta({ current, previous }: { current: string; previous: string }) {
  const a = Number(current); const b = Number(previous);
  if (!b) return <span className={styles.deltaFlat}>{a ? 'Pas de base de comparaison' : 'Stable'}</span>;
  const percent = (a - b) / b * 100;
  const up = percent >= 0;
  return <span className={up ? styles.deltaUp : styles.deltaDown}>{up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{up ? '+' : ''}{new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(percent)} % vs période précédente</span>;
}

function OccupancyRing({ rate }: { rate: number }) {
  const radius = 52; const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, rate));
  return <div className={styles.ring} role="img" aria-label={`Taux d’occupation ${clamped} %`}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r={radius} className={styles.ringTrack} />
      <circle cx="60" cy="60" r={radius} className={styles.ringValue} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - clamped / 100)} />
    </svg>
    <div><b>{clamped}<small>%</small></b><span>occupation</span></div>
  </div>;
}

function Panel({ kicker, title, icon: Icon, actions, className, children }: { kicker: string; title: ReactNode; icon?: typeof Activity; actions?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`${styles.panel} ${className ?? ''}`}>
    <div className={styles.panelHead}><div><p>{kicker}</p><h3>{title}</h3></div><div className={styles.panelHeadActions}>{actions}{Icon && <Icon size={17} />}</div></div>
    {children}
  </section>;
}

export default function OwnerOverview({ name, theme, mode = 'owner', platformOverview }: { name: string; theme: 'light' | 'dark'; mode?: 'owner' | 'platform'; platformOverview?: PlatformOverview | null }) {
  const [data, setData] = useState<Overview | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [preset, setPreset] = useState('today');
  const [granularity, setGranularity] = useState<PerformanceGranularity>('day');
  const [appliedPeriod, setAppliedPeriod] = useState<{ from: string; to: string } | null>(null);
  const [selectedShiftReport, setSelectedShiftReport] = useState<ShiftReport | null>(null);
  const [printReport, setPrintReport] = useState<'commissions' | 'bonuses' | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const query = new URLSearchParams();
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      query.set('groupBy', granularity);
      const response = await fetch(`/api/owner/overview?${query}`);
      const result = await response.json().catch(() => null) as (Overview & { error?: string }) | null;
      if (!response.ok) throw new Error(result?.error ?? `Le serveur n’a pas pu charger le tableau de bord (HTTP ${response.status}).`);
      if (!result) throw new Error('Le serveur a renvoyé une réponse invalide pour le tableau de bord.');
      setData(result as Overview);
      setAppliedPeriod({ from: (result as Overview).period.from, to: (result as Overview).period.to });
      if (!from && !to) { setFrom((result as Overview).period.from); setTo((result as Overview).period.to); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Impossible de charger le tableau de bord.'); }
    finally { setBusy(false); }
  }, [from, to, granularity]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); const refresh = window.setInterval(() => { void load(); }, 30000); return () => { window.clearTimeout(timer); window.clearInterval(refresh); }; }, [load]);

  function selectPreset(value: string) {
    const today = todayKey(data?.hotel.timezone ?? 'Africa/Brazzaville');
    let start = today;
    if (value === 'yesterday') start = shift(today, -1);
    if (value === 'week') start = shift(today, -6);
    if (value === 'month') start = `${today.slice(0, 7)}-01`;
    if (value === 'quarter') { const month = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1; start = `${today.slice(0, 4)}-${String(month).padStart(2, '0')}-01`; }
    if (value === 'year') start = `${today.slice(0, 4)}-01-01`;
    if (value === '99-years') start = `${Number(today.slice(0, 4)) - 99}${today.slice(4)}`;
    setPreset(value); setFrom(start); setTo(value === 'yesterday' ? shift(today, -1) : today);
    setGranularity(value === 'week' ? 'week' : value === 'month' || value === 'quarter' ? 'month' : value === 'year' || value === '99-years' ? 'year' : 'day');
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    event.preventDefault();
    setTab(TABS[next].key);
    tabRefs.current[next]?.focus();
  }

  const timezone = data?.hotel.timezone ?? 'Africa/Brazzaville';
  const fmt = (value: string | number) => data ? money(value, data.hotel.currency) : '—';
  const restaurantServerSales = data?.restaurant.salesByServer ?? [];
  const restaurantRecentOrders = data?.restaurant.recentOrders ?? [];
  const trendPoints = data?.trends ?? [];
  const trendMode = data?.trendMode ?? 'month';
  const historyMin = `${Number(todayKey(timezone).slice(0, 4)) - 99}${todayKey(timezone).slice(4)}`;
  const historyMax = todayKey(timezone);

  const invoiced = Number(data?.finance.invoiced ?? 0);
  const collected = Number(data?.finance.collected ?? 0);
  const collectionRate = invoiced > 0 ? Math.min(100, Math.round(collected / invoiced * 100)) : null;
  const result = data?.finance.estimatedOperatingResult ?? null;
  const resultNegative = result !== null && Number(result) < 0;
  const bonusBalanceTotal = data ? data.bonusBalances.reduce((sum, entry) => sum + Number(entry.balance), 0) : 0;
  const lowStock = data ? data.restaurantStock.filter((item) => item.quantity !== null && item.alertAt !== null && Number(item.quantity) <= Number(item.alertAt)).length : 0;

  const badges: Record<Tab, number> = {
    overview: data?.alerts.length ?? 0,
    finance: data?.debts.length ?? 0,
    team: 0,
    restaurant: lowStock,
    salesAgents: 0,
    ledger: data?.shiftReports.length ?? 0,
  };

  const roomSegments = data ? [
    { key: 'occupied', label: 'Occupées', value: data.rooms.occupied, className: styles.segOccupied },
    { key: 'reserved', label: 'Réservées', value: data.rooms.reserved, className: styles.segReserved },
    { key: 'available', label: 'Disponibles', value: data.rooms.available, className: styles.segAvailable },
    { key: 'dirty', label: 'À nettoyer / inspecter', value: data.rooms.dirty, className: styles.segDirty },
    { key: 'out', label: 'Hors service', value: data.rooms.outOfService, className: styles.segOut },
  ] : [];

  return <div className={styles.shell} data-theme={theme}>
    {mode === 'owner' && <header className={styles.hero}>
      <div className={styles.heroIntro}>
        <p className={styles.eyebrow}>{data?.hotel.name ?? 'BLISS HOTEL'} · Espace propriétaire</p>
        <h2>{greeting(timezone)}, <em>{name}</em></h2>
        <span className={styles.heroDate}>{longDate(timezone)}</span>
        <span className={styles.live} data-busy={busy || undefined}><i />{busy ? 'Actualisation…' : 'Données réelles · mise à jour toutes les 30 s'}</span>
      </div>
      {data && <div className={styles.heroFigures}>
        <OccupancyRing rate={data.rooms.occupancyRate} />
        <dl className={styles.heroStats}>
          <div><dt>Facturé</dt><dd>{fmt(data.finance.invoiced)}</dd><Delta current={data.finance.invoiced} previous={data.finance.previousInvoiced} /></div>
          <div><dt>Encaissé</dt><dd>{fmt(data.finance.collected)}</dd><Delta current={data.finance.collected} previous={data.finance.previousCollected} /></div>
          <div><dt>Résultat estimé</dt><dd className={resultNegative ? styles.negative : ''}>{result === null ? '—' : fmt(result)}</dd><span className={styles.deltaFlat}>Facturé − dépenses enregistrées</span></div>
        </dl>
      </div>}
    </header>}

    <section className={styles.toolbar} aria-label="Période analysée">
      <div className={styles.presets} role="group" aria-label="Périodes rapides">
        {PRESETS.map(([key, label]) => <button key={key} type="button" aria-pressed={preset === key} className={preset === key ? styles.selected : ''} onClick={() => selectPreset(key)}>{label}</button>)}
        <button type="button" aria-pressed={preset === '99-years'} className={preset === '99-years' ? styles.selected : ''} onClick={() => selectPreset('99-years')} title="Afficher les 99 dernières années"><History size={13} />Tout l’historique</button>
      </div>
      <div className={styles.dates}>
        <label>Du<DateInput min={historyMin} max={historyMax} value={from} onChange={(event) => { setFrom(event.target.value); setPreset('custom'); }} /></label>
        <label>Au<DateInput min={historyMin} max={historyMax} value={to} onChange={(event) => { setTo(event.target.value); setPreset('custom'); }} /></label>
        <button className={styles.refresh} type="button" disabled={busy} onClick={() => void load()} aria-label="Actualiser" title="Actualiser"><RefreshCw size={15} className={busy ? styles.spin : ''} /></button>
      </div>
    </section>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && !data && <div className={styles.skeleton} aria-label="Chargement des données propriétaires"><span /><span /><span /></div>}

    {data && <>
      <nav className={styles.tabs} role="tablist" aria-label="Sections du tableau de bord">
        {TABS.map(({ key, label, icon: Icon }, index) => <button
          key={key}
          ref={(element) => { tabRefs.current[index] = element; }}
          id={`owner-tab-${key}`}
          type="button"
          role="tab"
          aria-selected={tab === key}
          aria-controls={`owner-panel-${key}`}
          tabIndex={tab === key ? 0 : -1}
          className={tab === key ? styles.tabActive : ''}
          onClick={() => setTab(key)}
          onKeyDown={(event) => onTabKey(event, index)}
        ><Icon size={15} /><span>{label}</span>{badges[key] > 0 && <em aria-label={`${badges[key]} élément(s) à suivre`}>{badges[key]}</em>}</button>)}
      </nav>

      <div key={tab} id={`owner-panel-${tab}`} role="tabpanel" aria-labelledby={`owner-tab-${tab}`} className={styles.tabPanel}>

        {tab === 'overview' && <>
          {mode === 'platform' && platformOverview && <section className={styles.grid}>
            <Panel kicker="Accès & personnel" title="Comptes par rôle" icon={Activity}>
              <div className={styles.rows}>
                <span>Propriétaires <b>{platformOverview.counts.owners}</b></span>
                <span>Administration hôtel <b>{platformOverview.counts.hotelAdmins}</b></span>
                <span>Direction <b>{platformOverview.counts.managers}</b></span>
                <span>Réception <b>{platformOverview.counts.receptionists}</b></span>
                <span>Autres rôles <b>{platformOverview.counts.otherStaff}</b></span>
              </div>
              <p className={styles.note}>{platformOverview.counts.users} comptes · {platformOverview.counts.activeUsers} actifs · {platformOverview.counts.suspendedUsers} suspendus · {platformOverview.counts.newUsersThisWeek} nouveau(x) cette semaine</p>
            </Panel>
            <Panel kicker="Santé de la plateforme" title="État des services" icon={Activity}>
              <div className={styles.rows}>
                <span>Base de données <b>{platformOverview.services.database === 'available' ? 'Connectée' : 'Indisponible'}</b></span>
                <span>Sessions actives <b>{platformOverview.counts.activeSessions}</b></span>
                <span>Échecs de connexion · 24 h <b>{platformOverview.security.failedLogins24h}</b></span>
                <span>Comptes verrouillés <b>{platformOverview.security.lockedAccounts}</b></span>
              </div>
            </Panel>
          </section>}

          {data.alerts.length > 0 && <section className={styles.vigilance} aria-label="Points de vigilance">
            <AlertTriangle size={16} />
            <ul>{data.alerts.map((item) => <li key={item.type}>{item.label}</li>)}</ul>
          </section>}

          <section className={styles.kpis} aria-label="Indicateurs financiers">
            <article className={styles.kpi}>
              <span><CircleDollarSign size={15} />Chiffre d’affaires facturé</span>
              <strong>{fmt(data.finance.invoiced)}</strong>
              <small>{data.finance.invoiceCount} facture(s)</small>
              <Delta current={data.finance.invoiced} previous={data.finance.previousInvoiced} />
            </article>
            <article className={styles.kpi}>
              <span><Wallet size={15} />Réellement encaissé</span>
              <strong>{fmt(data.finance.collected)}</strong>
              <small>{data.finance.paymentCount} paiement(s){collectionRate !== null ? ` · ${collectionRate} % du facturé` : ''}</small>
              {collectionRate !== null && <div className={styles.meter} role="img" aria-label={`Taux d’encaissement ${collectionRate} %`}><i style={{ width: `${collectionRate}%` }} /></div>}
              <Delta current={data.finance.collected} previous={data.finance.previousCollected} />
            </article>
            <article className={styles.kpi}>
              <span><Activity size={15} />Dépenses enregistrées</span>
              <strong>{fmt(data.finance.expenses)}</strong>
              <small>{data.finance.expenseCount} mouvement(s) de dépense</small>
              {data.finance.expenseBreakdown.slice(0, 3).map((item) => <small key={item.type} className={styles.kpiLine}><span>{item.type}</span><b>{fmt(item.amount)}</b></small>)}
            </article>
            <article className={styles.kpi}>
              <span><AlertTriangle size={15} />Créances ouvertes</span>
              <strong>{fmt(data.finance.outstanding)}</strong>
              <small>{data.finance.debtors} client(s) avec un solde à régler</small>
              <button type="button" className={styles.linkButton} onClick={() => setTab('finance')}>Voir le détail →</button>
            </article>
          </section>

          <Panel kicker="Exploitation · en ce moment" title="État de l’hôtel" icon={BedDouble}>
            <div className={styles.roomBar} role="img" aria-label={roomSegments.map((segment) => `${segment.label} ${segment.value}`).join(', ')}>
              {roomSegments.filter((segment) => segment.value > 0).map((segment) => <i key={segment.key} className={segment.className} style={{ flexGrow: segment.value }} title={`${segment.label} : ${segment.value}`} />)}
              {data.rooms.total === 0 && <i className={styles.segEmpty} style={{ flexGrow: 1 }} />}
            </div>
            <ul className={styles.legend}>
              {roomSegments.map((segment) => <li key={segment.key}><i className={segment.className} /><span>{segment.label}</span><b>{segment.value}</b></li>)}
              <li><i className={styles.segMaint} /><span>dont maintenance technique</span><b>{data.rooms.maintenance}</b></li>
            </ul>
            <div className={styles.flow}>
              <div><LogIn size={16} /><b>{data.operations.turnover.checkInsDone}<small> / {data.operations.turnover.checkInsDone + data.operations.turnover.checkInsPending}</small></b><span>Check-in(s) aujourd’hui</span></div>
              <div><LogOut size={16} /><b>{data.operations.turnover.checkOutsDone}<small> / {data.operations.turnover.checkOutsDone + data.operations.turnover.checkOutsPending}</small></b><span>Check-out(s) aujourd’hui</span></div>
              <div><BedDouble size={16} /><b>{data.operations.activeStays}</b><span>Séjours actifs</span></div>
              <div><CalendarDays size={16} /><b>{data.operations.arrivals}<small> · {data.operations.departures}</small></b><span>Arrivées · départs de la période</span></div>
              <div><FileText size={16} /><b>{data.operations.pendingReservations}</b><span>Réservations en attente</span></div>
            </div>
          </Panel>

          <Panel kicker="Commerciales · jour par jour" title="Clients amenés par les commerciales" icon={Users}>
            {data.salesAgentDays.length ? <div className={styles.tableWrap} style={{ maxHeight: 320, overflowY: 'auto' }}><table><thead><tr><th>Jour</th><th>Commerciale · client amené</th></tr></thead><tbody>{data.salesAgentDays.map((day) => <tr key={day.date}><td>{shortDay(day.date)}</td><td>{day.entries.length ? day.entries.map((entry) => <div key={entry.reference}><b>{entry.agentName}</b> ({entry.agentPhone}) · {entry.client}{entry.room ? ` · chambre ${entry.room}` : ''}</div>) : 'Aucune commerciale n’a apporté de client.'}</td></tr>)}</tbody></table></div> : <p className={styles.note}>Le suivi des commerciales commence le 14/12/2026.</p>}
          </Panel>

          <Panel kicker={`Tendances · ${trendMode === 'day' ? 'par jour' : trendMode === 'week' ? 'par semaine' : trendMode === 'month' ? 'par mois' : 'par année'}`} title="Hébergement, facturation et bar-restaurant" icon={Activity}>
            <RevenueTrendChart data={trendPoints} currency={data.hotel.currency} />
            {trendPoints.length === 0 && <p className={styles.note}>Aucun mouvement enregistré sur cette période. Le graphique reste prêt à afficher les prochaines opérations.</p>}
          </Panel>

          <section className={styles.panel}><HotelStatsPanel /></section>
        </>}

        {tab === 'finance' && <>
          <section className={styles.grid}>
            <Panel kicker="Analyse financière" title="Résultat opérationnel estimé" icon={CircleDollarSign}>
              <strong className={`${styles.result} ${resultNegative ? styles.negative : ''}`}>{result === null ? 'Données non disponibles' : fmt(result)}</strong>
              <div className={styles.equation}>
                <div><span>Facturé</span><b>{fmt(data.finance.invoiced)}</b><small>{data.finance.invoiceCount} facture(s)</small></div>
                <i aria-hidden="true">−</i>
                <div><span>Dépenses</span><b>{fmt(data.finance.expenses)}</b><small>{data.finance.expenseCount} mouvement(s)</small></div>
                <i aria-hidden="true">=</i>
                <div><span>Résultat</span><b className={resultNegative ? styles.negative : ''}>{result === null ? '—' : fmt(result)}</b><small>indicatif</small></div>
              </div>
              {data.finance.expenseBreakdown.length > 0 && <div className={styles.expenseList}>{data.finance.expenseBreakdown.map((item) => <div key={item.type}><span>{item.type}</span><b>{fmt(item.amount)}</b><small>{item.count} mouvement(s)</small></div>)}</div>}
              <p className={styles.note}>Calcul indicatif : chiffre d’affaires facturé − dépenses enregistrées (clôtures de service, commissions apporteur déduites de caisse et bonus de réception versés). Ce n’est pas un bénéfice net certifié : les charges générales et les écritures comptables ne sont pas configurées.</p>
            </Panel>
            <div className={styles.stack}>
              <Panel kicker="Encaissements" title={`${fmt(data.finance.collected)} encaissés`} icon={Wallet}>
                {collectionRate !== null ? <><div className={styles.meter + ' ' + styles.meterLarge}><i style={{ width: `${collectionRate}%` }} /></div><p className={styles.note}>{collectionRate} % du chiffre d’affaires facturé sur la période · {data.finance.paymentCount} paiement(s).</p></> : <p className={styles.note}>Aucune facture sur la période : pas de taux d’encaissement calculable.</p>}
                <div className={styles.rows}>
                  <span>Facturé période précédente <b>{fmt(data.finance.previousInvoiced)}</b></span>
                  <span>Encaissé période précédente <b>{fmt(data.finance.previousCollected)}</b></span>
                  <span>Période comparée <b>{shortDay(data.period.previousFrom)} – {shortDay(data.period.previousTo)}</b></span>
                </div>
              </Panel>
              <Panel kicker="Caisse" title="Rapprochements de la période" icon={Wallet}>
                <div className={styles.miniStats}><div><b>{data.cash.closedSessions}</b><span>Clôtures</span></div><div><b className={Number(data.cash.variance) < 0 ? styles.negative : ''}>{fmt(data.cash.variance)}</b><span>Écart cumulé signé</span></div></div>
                {data.cash.discrepancies.length > 0 ? <ul className={styles.list}>{data.cash.discrepancies.slice(0, 4).map((entry) => <li key={entry.id}><b>{fmt(entry.amount)}</b><span>{entry.operator} · {entry.closedAt ? dateTime(entry.closedAt, timezone) : '—'}</span></li>)}</ul> : <p className={styles.note}>Aucun écart de clôture sur cette période.</p>}
              </Panel>
            </div>
          </section>
          <Panel kicker="Créances" title={`Soldes à suivre · ${fmt(data.finance.outstanding)}`} icon={AlertTriangle}>
            {data.debts.length ? <div className={styles.tableWrap}><table><thead><tr><th>Client / séjour</th><th>Chambre</th><th>Facturé</th><th>Payé</th><th>Solde</th></tr></thead><tbody>{data.debts.map((debt) => <tr key={debt.reference}><td>{debt.client}<small>{debt.reference}</small></td><td>{debt.room ?? '—'}</td><td>{fmt(debt.billed)}</td><td>{fmt(debt.paid)}</td><td><b>{fmt(debt.balance)}</b></td></tr>)}</tbody></table></div> : <p className={styles.note}>Aucune créance ouverte à signaler.</p>}
          </Panel>
          <Panel kicker="Départs avec solde" title={`Check-out sans solde complet · ${data.unpaidCheckouts.length}`} icon={AlertTriangle}>
            {data.unpaidCheckouts.length ? <div className={styles.tableWrap}><table><thead><tr><th>Client / séjour</th><th>Chambre</th><th>Départ</th><th>Réceptionniste</th><th>Justificatif</th><th>Reste dû</th></tr></thead><tbody>{data.unpaidCheckouts.map((item) => <tr key={item.id}><td>{item.client}<small>{item.reference}</small></td><td>{item.room ?? '—'}</td><td>{new Date(item.checkedOutAt).toLocaleString('fr-FR')}</td><td>{item.receptionist}</td><td>{item.justification}</td><td><b>{fmt(item.balance)}</b></td></tr>)}</tbody></table></div> : <p className={styles.note}>Aucun départ avec solde impayé.</p>}
          </Panel>
          <OwnerRoomRates currency={data.hotel.currency} onApplied={() => void load()} />
        </>}

        {tab === 'team' && <>
          <section className={styles.grid}>
            <Panel kicker="Commissions d’apport" title={`${fmt(data.commissions.total)} · ${data.commissions.count} commission(s)`} icon={Wallet}>
              {data.commissions.byReceptionist.length ? <div className={styles.tableWrap}><table><thead><tr><th>Réceptionniste</th><th>Total déduit de caisse</th></tr></thead><tbody>{data.commissions.byReceptionist.map((entry) => <tr key={entry.name}><td>{entry.name}</td><td><strong>{fmt(entry.amount)}</strong></td></tr>)}</tbody></table></div> : <p className={styles.note}>Aucune commission enregistrée sur cette période.</p>}
              <p className={styles.note}>Ces montants diminuent la caisse et ne sont pas ajoutés aux factures des clients.</p>
            </Panel>
            <Panel kicker="Personnel" title="Comptes et connexions" icon={Users}>
              <p className={styles.note}>{data.staff.activeAccounts} comptes actifs · suivi de présence non configuré.</p>
              <ul className={styles.people}>{data.staff.recentAccounts.map((user) => <li key={user.id}><span><b>{user.name}</b><span>{user.role} · {user.lastLoginAt ? dateTime(user.lastLoginAt, timezone) : 'Jamais connecté'}</span></span><em className={user.active ? styles.statusOn : styles.statusOff}>{user.active ? 'Actif' : 'Suspendu'}</em></li>)}</ul>
            </Panel>
          </section>
          <Panel kicker="Détail des commissions · bénéficiaires" title={`${data.commissionRecipients.length} versement(s)`} icon={Wallet} actions={<button className={styles.printButton} type="button" onClick={() => setPrintReport('commissions')}><Printer size={13} />Imprimer la liste</button>}>
            {data.commissionRecipients.length ? <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Réceptionniste</th><th>Bénéficiaire</th><th>Téléphone</th><th>Réservation</th><th>Montant</th></tr></thead><tbody>{data.commissionRecipients.map((entry) => <tr key={entry.id}><td>{dateTime(entry.createdAt, timezone)}</td><td>{entry.receptionist}</td><td>{entry.beneficiaryName}</td><td>{entry.phone ?? '—'}</td><td>{entry.reservation}</td><td><strong>{fmt(entry.amount)}</strong></td></tr>)}</tbody></table></div> : <p className={styles.note}>Aucun bénéficiaire renseigné pour cette période.</p>}
          </Panel>
          <Panel kicker="Bonus logement de réception · soldes actuels" title={`${fmt(bonusBalanceTotal.toFixed(2))} en commissions logement acquises`} icon={Wallet} actions={<button className={styles.printButton} type="button" onClick={() => setPrintReport('bonuses')}><Printer size={13} />Imprimer la liste</button>}>
            {data.bonusBalances.length ? <div className={styles.tableWrap}><table><thead><tr><th>Réceptionniste</th><th>Séjours</th><th>Bonus logement gagné</th><th>Versé</th><th>Solde</th><th>Versement</th></tr></thead><tbody>{data.bonusBalances.map((entry) => <tr key={entry.id}><td>{entry.name}</td><td>{entry.count}</td><td>{fmt(entry.earned)}</td><td>{fmt(entry.paid)}</td><td><strong>{fmt(entry.balance)}</strong></td><td><BonusPayoutButton userId={entry.id} name={entry.name} balance={entry.balance} onPaid={() => void load()} /></td></tr>)}</tbody></table></div> : <p className={styles.note}>Aucune commission logement enregistrée.</p>}
            <p className={styles.note}>La commission logement dépend du tarif de nuitée final enregistré pour chaque réservation.</p>
          </Panel>
          <ReceptionistPerformance data={data.receptionistPerformance} currency={data.hotel.currency} timezone={timezone} theme={theme} granularity={granularity} onGranularityChange={setGranularity} className={styles.unifiedCard} />
        </>}

        {tab === 'restaurant' && <>
          <section className={styles.kpis + ' ' + styles.kpis3}>
            <article className={styles.kpi}><span><BedDouble size={15} />Clients logés</span><strong>{fmt(data.restaurant.lodged.amount)}</strong><small>{data.restaurant.lodged.orders} commande(s) · {fmt(data.restaurant.lodged.paidAmount)} encaissé</small></article>
            <article className={styles.kpi}><span><Utensils size={15} />Clients non logés</span><strong>{fmt(data.restaurant.nonLodged.amount)}</strong><small>{data.restaurant.nonLodged.orders} commande(s) · {fmt(data.restaurant.nonLodged.paidAmount)} encaissé</small></article>
            <article className={styles.kpi}><span><CircleDollarSign size={15} />Commandes non rejetées</span><strong>{fmt(data.restaurant.orderAmount)}</strong><small>{data.restaurant.orders} commande(s) au total</small></article>
          </section>
          <Panel kicker="Restaurant" title="Ventes et activité des caissiers bar" icon={Utensils}>
            <div className={styles.pipeline}>
              <div><b>{data.restaurant.pending}</b><span>En attente</span></div>
              <div><b>{data.restaurant.preparing + data.restaurant.confirmed + data.restaurant.ready}</b><span>En cours</span></div>
              <div><b>{data.restaurant.served}</b><span>Servies</span></div>
              <div className={data.restaurant.rejected ? styles.pipelineWarn : ''}><b>{data.restaurant.rejected}</b><span>Rejetées</span></div>
            </div>
            {restaurantServerSales.length > 0 && <div className={styles.tableWrap}><table><thead><tr><th>Caissier(ère)</th><th>Commandes</th><th>Servies</th><th>Ventes servies</th><th>Encaissements directs</th></tr></thead><tbody>{restaurantServerSales.map((server) => <tr key={server.name}><td>{server.name}</td><td>{server.orders}</td><td>{server.served}</td><td>{fmt(server.sales)}</td><td>{fmt(server.collected)}</td></tr>)}</tbody></table></div>}
            {restaurantRecentOrders.length > 0 && <><h4 className={styles.subhead}>Commandes récentes</h4><div className={styles.tableWrap}><table><thead><tr><th>Commande / client</th><th>Caissier(ère)</th><th>État / règlement</th><th>Montant</th></tr></thead><tbody>{restaurantRecentOrders.map((order) => <tr key={order.id}><td>{order.number} · {order.guestName}<small>{order.room ? `Ch. ${order.room.number}` : 'Client non logé'}</small></td><td>{order.createdByName}</td><td>{order.status}{order.paidAt ? <small>Payé par {order.paymentMethod?.name ?? 'moyen désactivé'}</small> : <small>À imputer au folio</small>}</td><td>{fmt(order.totalAmount)}</td></tr>)}</tbody></table></div></>}
            <p className={styles.note}>{data.restaurant.note}</p>
          </Panel>
          <Panel kicker="Bar · inventaire" title="Niveaux de stock et seuils d’alerte" icon={Utensils}>
            {data.restaurantStock.length ? <div className={styles.tableWrap}><table><thead><tr><th>Produit</th><th>Stock</th><th>Seuil</th><th>Dernier comptage</th></tr></thead><tbody>{data.restaurantStock.map((item) => { const low = item.quantity !== null && item.alertAt !== null && Number(item.quantity) <= Number(item.alertAt); return <tr key={item.id} className={low ? styles.rowWarn : ''}><td>{item.name}{low && <small>Sous le seuil d’alerte</small>}</td><td>{item.quantity === null ? 'Non compté' : `${item.quantity} ${item.unit ?? ''}`}</td><td>{item.alertAt === null ? '—' : `${item.alertAt} ${item.unit ?? ''}`}</td><td>{item.lastCount ? `${item.lastCount.by} · ${dateTime(item.lastCount.at, timezone)}` : '—'}</td></tr>; })}</tbody></table></div> : <p className={styles.note}>Aucun produit de bar inventorié.</p>}
          </Panel>
        </>}

        {tab === 'salesAgents' && <SalesAgentsPanel />}

        {tab === 'ledger' && <>
          <BusinessActivityExplorer currency={data.hotel.currency} timezone={timezone} className={styles.unifiedCard} />
          <Panel kicker={`Réception & bar-restaurant · ${data.shiftReports.length} rapport(s) sur la période`} title="Rapports de fin de service" icon={FileText}>
            {data.shiftReports.length ? <div className={styles.tableWrap}><table><thead><tr><th>Service / date</th><th>Responsable</th><th>Clients réservés</th><th>Factures soldées</th><th>Paiements</th><th>Commerciales</th><th>Document</th></tr></thead><tbody>{data.shiftReports.map((report) => { const rooms = [...new Set(report.summary.reservations?.clients.flatMap((client) => client.rooms ?? []) ?? [])]; return <tr key={report.id}><td>{report.summary.department === 'BAR_RESTAURANT' ? 'Bar & restaurant · 08 h à 08 h le lendemain' : `Réception · ${report.shiftType === 'DAY' ? 'Jour' : 'Nuit'}`}<small>Heures réelles : {dateTime(report.startedAt, timezone)} – {dateTime(report.endedAt, timezone)}</small></td><td>{report.user.name}</td><td>{report.summary.reservations?.clientsCount ?? '—'}{report.summary.reservations && <small>{report.summary.reservations.paidClients} payés · {report.summary.reservations.unpaidClients} non payés</small>}{rooms.length > 0 && <small>Chambres : {rooms.join(', ')}</small>}</td><td>{report.summary.invoicesSettled?.count ?? '—'}</td><td>{report.summary.payments.count}</td><td>{!report.summary.salesAgents ? '—' : report.summary.salesAgents.length ? report.summary.salesAgents.map((entry) => <div key={entry.reference}><b>{entry.agentName}</b> · client {entry.client}</div>) : 'Aucune'}</td><td><button className={styles.printButton} type="button" onClick={() => setSelectedShiftReport(report)}><FileText size={13} />Voir / PDF</button></td></tr>; })}</tbody></table></div> : <p className={styles.note}>Aucun rapport de service sur cette période.</p>}
          </Panel>
          <section className={styles.grid}>
            <Panel kicker="Journal d’audit" title="Opérations récentes" icon={Activity}>
              {data.audit.length ? <ol className={styles.timeline}>{data.audit.map((event) => <li key={event.id}><b>{event.action.replaceAll('_', ' ').toLowerCase()}</b><span>{event.actor} · {dateTime(event.createdAt, timezone)} · {event.result}{event.targetId ? ` · ${event.targetId}` : ''}</span></li>)}</ol> : <p className={styles.note}>Aucune opération journalisée sur cette période.</p>}
            </Panel>
            <Panel kicker="Vigilance" title="Points à surveiller" icon={AlertTriangle}>
              {data.alerts.length ? <ul className={styles.alerts}>{data.alerts.map((item) => <li key={item.type}>{item.label}</li>)}</ul> : <p className={styles.note}>Aucune alerte issue des données disponibles.</p>}
              <p className={styles.note}>Réservations annulées sur la période : {data.operations.cancelledReservations}.</p>
            </Panel>
          </section>
          <section className={styles.unavailable}><b>Données / fonctionnalités non disponibles dans le système actuel</b><span>Grand livre général et bancaire · dépenses hors rapports de clôture · historique tarifaire · présence du personnel · rentabilité complète par chambre · rapprochements bancaires · export Excel · assistant IA.</span></section>
        </>}
      </div>

      <footer className={styles.footer}>Période affichée : {shortDay(appliedPeriod?.from ?? data.period.from)} – {shortDay(appliedPeriod?.to ?? data.period.to)}. Les factures ne sont pas des encaissements. Les montants du restaurant sont présentés à part pour éviter de les compter deux fois avec les folios. Aucun solde de trésorerie n’est déduit du chiffre d’affaires.</footer>
    </>}
    {selectedShiftReport && data && <ShiftReportPrintDialog report={selectedShiftReport} hotel={{ name: data.hotel.name, currency: data.hotel.currency, timezone: data.hotel.timezone }} close={() => setSelectedShiftReport(null)} />}
    {printReport && data && <OwnerReportsPrintDialog kind={printReport} hotel={{ name: data.hotel.name, currency: data.hotel.currency, timezone: data.hotel.timezone }} period={{ from: data.period.from, to: data.period.to }} commissions={data.commissionRecipients} bonuses={data.bonuses.byReceptionist} close={() => setPrintReport(null)} />}
  </div>;
}
