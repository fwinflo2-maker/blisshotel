'use client';

import { DateInput } from '@/components/date-input';
import { useCallback, useEffect, useState } from 'react';
import { ProfileLauncher } from '@/components/profile-settings';
import { ArrowLeftRight, Banknote, Users, Building2, CalendarDays, ChartNoAxesCombined, Download, FileText, LayoutDashboard, LogOut, PackageOpen, Printer, ReceiptText, RefreshCw, TrendingUp, Utensils, Wallet } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CockpitBars } from '@/components/cockpit-charts';
import { DashboardThemeToggle, useDashboardTheme } from '@/components/dashboard-theme';
import { RevenueTrendChart, type TrendPoint } from '@/components/dashboard-charts';
import OwnerClientRecords from '@/app/proprietaire/owner-client-records';
import ShiftReportsWorkspace from '@/features/shift-reports/shift-reports-workspace';
import BusinessActivityExplorer from '@/components/business-activity-explorer';
import BonusPayoutButton from '@/components/bonus-payout-button';
import HotelStatsPanel from '@/features/stats/hotel-stats';
import RestaurantCatalogManager from '@/features/accounting/restaurant-catalog';
import RestaurantStockManager from '@/features/accounting/restaurant-stock';
import RestaurantDepots from '@/features/accounting/restaurant-depots';
import RestaurantTeam from '@/features/accounting/restaurant-team';
import './accounting.css';
import '../super-admin/super-admin.css';

type AccountingData = {
  trends: TrendPoint[];
  summary: { invoicesCount: number; invoicedAmount: string; paymentsCount: number; collectedAmount: string; expensesCount: number; expensesAmount: string; openFoliosCount: number; outstandingBalance: string; receivablesAging: { count: number; amount: string }[]; closedCashSessions: number; cashVariance: string; previousInvoiced: string; previousCollected: string; estimatedOperatingResult: string | null; inventory: { mainValue: string; salesValue: string; totalValue: string; lowStockCount: number; uncountedCount: number; purchaseAmount: string; purchaseQuantity: string; salesQuantity: string; lossQuantity: string; internalUseQuantity: string; countCount: number; transferCount: number }; expenseBreakdown: { type: string; amount: string; count: number }[]; commissions: { total: string; count: number; byReceptionist: { name: string; amount: string; people: { name: string; phone: string | null }[] }[] }; commissionEntries: { id: string; receptionist: string; clientName: string; phone: string | null; reservation: string; amount: string; createdAt: string }[]; bonuses: { total: string; paid: string; balance: string; count: number; byReceptionist: { id: string; name: string; earned: string; balance: string; count: number }[] }; bonusBalances: { id: string; name: string; earned: string; paid: string; balance: string; count: number }[] };
  frontDeskActivity: { action: string; at: string; receptionist: string; reservationId: string | null }[];
  stayEvents: { kind: 'CHECK_IN' | 'CHECK_OUT'; at: string; operator: string; client: string; room: string; reference: string; stayType: string }[];
  scheduledDepartures: { reference: string; client: string; room: string; stayType: string; departureAt: string }[];
  roomBoard: { id: string; number: string; floor: string | null; status: 'OCCUPIED' | 'AVAILABLE' | 'OUT_OF_SERVICE'; occupant: string | null; stayType: string | null; departureDate: string | null; departureToday: boolean; rate?: string; rateMin?: string; rateMax?: string }[];
  recentPayments: { id: string; amount: string; reference: string | null; createdAt: string; receivedBy: string; method: string; reservation: string; client: string }[];
  recentExpenses: { id: string; description: string; amount: string; createdAt: string; method: string; shiftType: string; operator: string }[];
  cashSessions: { id: string; openedAt: string; closedAt: string | null; shiftType: 'DAY' | 'NIGHT' | null; shiftStartedAt: string | null; shiftEndedAt: string | null; openingAmount: string; expectedCash: string | null; countedAmount: string | null; variance: string | null; user: { name: string } }[];
  modules: { expenses: string; bankReconciliation: string };
  restaurant: { orderCount: number; servedCount: number; breakfastAssociations: { count: number; amount: string }; salesAmount: string; totalOrderAmount: string; lodgedSales: { orders: number; amount: string }; nonLodgedSales: { orders: number; amount: string }; paidAmount: string; salesByServer: { name: string; orders: number; served: number; sales: string; collected: string }[]; orders: { id: string; number: string; guestName: string; status: string; totalAmount: string; createdAt: string; createdByName: string; paidAt: string | null; paidByName: string | null; paymentMethod: { id: string; code: string; name: string } | null; room: string | null; lines: { name: string; quantity: number }[] }[]; stock: { id: string; name: string; category: string; deleted: boolean; quantity: string | null; mainQuantity: string | null; purchasePrice: string | null; unit: string | null; alertAt: string | null; counts: { quantity: string; previousQuantity: string | null; by: string; at: string; note: string | null }[] }[] };
};

const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const stockCategoryLabels: Record<string, string> = { FOOD: 'Plats', DRINK: 'Boissons', BREAKFAST: 'Petit-déjeuner', SOFT_DRINK: 'Boissons gazeuses', JUICE: 'Jus', WATER: 'Eaux', BEER: 'Bières', WINE: 'Vins', WHISKY: 'Whiskys', SPIRIT: 'Spiritueux', COCKTAIL: 'Cocktails', STARTER: 'Entrées', DESSERT: 'Desserts', OTHER: 'Autres produits' };
const stockCategoryGroups = [
  { name: 'Bar', categories: ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'] },
  { name: 'Restaurant', categories: ['FOOD', 'STARTER', 'DESSERT', 'BREAKFAST'] },
  { name: 'Autres produits', categories: ['OTHER'] },
];

type AccountingSection = 'overview' | 'stats' | 'receivables' | 'payments' | 'expenses' | 'restaurant' | 'restaurant-overview' | 'restaurant-depots' | 'restaurant-team' | 'inventory-accounting' | 'carte' | 'inventory' | 'clients' | 'shift-reports';
const sectionMeta: Record<AccountingSection, { title: string; subtitle: string }> = {
  overview: { title: 'Vue d’ensemble comptable', subtitle: 'Encaissements, factures, dépenses et résultat estimé de la période.' },
  stats: { title: 'Statistiques hôtelières', subtitle: 'Occupation, tarifs moyens, encaissements, créances et mix des paiements.' },
  receivables: { title: 'Créances clients', subtitle: 'Ancienneté des soldes ouverts sur les folios.' },
  payments: { title: 'Paiements & caisses', subtitle: 'Encaissements récents et clôtures de caisse de la période.' },
  expenses: { title: 'Dépenses', subtitle: 'Dépenses signalées par la réception sur la période.' },
  restaurant: { title: 'Bar & restaurant', subtitle: 'Dépôts, achats, transferts, ventes et encaissements du bar-restaurant.' },
  'restaurant-overview': { title: 'Bar & restaurant', subtitle: 'Ventes, encaissements et activité du bar-restaurant.' },
  'restaurant-depots': { title: 'Dépôts & transferts', subtitle: 'Achats et transferts du dépôt principal au dépôt ventes.' },
  'restaurant-team': { title: 'Équipe bar & resto', subtitle: 'Gestion des comptes de l’équipe du bar-restaurant.' },
  'inventory-accounting': { title: 'Inventaire', subtitle: 'Comptage physique, stocks et mouvements du bar et du restaurant.' },
  carte: { title: 'Carte & produits', subtitle: 'Gestion des plats, boissons et tarifs du bar-restaurant.' },
  inventory: { title: 'Inventaire', subtitle: 'Comptage physique, stocks et mouvements du bar et du restaurant.' },
  clients: { title: 'Clients et séjours', subtitle: 'Fiches clients et historique des séjours.' },
  'shift-reports': { title: 'Rapports de service', subtitle: 'Rapports de fin de service de la réception et du bar-restaurant.' },
};
const navItems: { id: AccountingSection; href: string; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', href: '/comptabilite', label: 'Vue d’ensemble', icon: LayoutDashboard },
  { id: 'stats', href: '/comptabilite/statistiques', label: 'Statistiques', icon: TrendingUp },
  { id: 'receivables', href: '/comptabilite/creances', label: 'Créances clients', icon: ChartNoAxesCombined },
  { id: 'payments', href: '/comptabilite/paiements', label: 'Paiements & caisses', icon: Banknote },
  { id: 'expenses', href: '/comptabilite/depenses', label: 'Dépenses', icon: ReceiptText },
  { id: 'restaurant-overview', href: '/comptabilite/bar-restaurant', label: 'Bar & restaurant', icon: Utensils },
  { id: 'clients', href: '/comptabilite/clients', label: 'Clients et séjours', icon: Building2 },
  { id: 'shift-reports', href: '/comptabilite/rapports-de-service', label: 'Rapports de service', icon: FileText },
];

export default function AccountingWorkspace({ name, section = 'overview' }: { name: string; section?: AccountingSection }) {
  const router = useRouter();
  const pathname = usePathname();
  const { theme, toggleTheme } = useDashboardTheme();
  const today = dateKey(new Date());
  const historyMin = `${Number(today.slice(0, 4)) - 99}${today.slice(4)}`;
  const monthStart = dateKey(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<AccountingData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [periodPreset, setPeriodPreset] = useState<'day' | 'week' | 'month' | 'year' | 'custom'>('month');
  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/accounting/overview?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const result = await response.json().catch(() => null) as (AccountingData & { error?: string }) | null;
      if (!response.ok) throw new Error(result?.error ?? `Le serveur n’a pas pu charger le tableau de bord (HTTP ${response.status}).`);
      if (!result) throw new Error('Le serveur a renvoyé une réponse invalide pour le tableau de bord.');
      setData(result as AccountingData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement impossible.');
    } finally {
      setBusy(false);
    }
  }, [from, to]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    const refresh = window.setInterval(() => { void load(); }, 30000);
    return () => { window.clearTimeout(timer); window.clearInterval(refresh); };
  }, [load]);
  const money = (amount: string) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF' }).format(Number(amount));
  const inventoryItems = data?.restaurant.stock ?? [];
  const currentInventoryItems = inventoryItems.filter((item) => !item.deleted);
  const uncountedInventory = currentInventoryItems.filter((item) => item.counts.length === 0);
  const countEntriesTotal = inventoryItems.reduce((total, item) => total + item.counts.length, 0);
  const inventoryCountEntries = inventoryItems.flatMap((item) => item.counts.map((count) => ({ item, count }))).sort((a, b) => new Date(b.count.at).getTime() - new Date(a.count.at).getTime());
  const lowStockItems = currentInventoryItems.filter((item) => item.quantity !== null && (Number(item.quantity) <= 0 || (item.alertAt !== null && Number(item.quantity) <= Number(item.alertAt)))).length;
  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/connexion');
    router.refresh();
  }
  const summary = data?.summary;
  function setPreset(preset: Exclude<typeof periodPreset, 'custom'>) {
    const end = new Date();
    const start = new Date(end);
    if (preset === 'day') start.setHours(0, 0, 0, 0);
    if (preset === 'week') start.setDate(end.getDate() - ((end.getDay() + 6) % 7));
    if (preset === 'month') start.setDate(1);
    if (preset === 'year') start.setMonth(0, 1);
    setFrom(dateKey(start)); setTo(dateKey(end)); setPeriodPreset(preset);
  }
  function exportReport() {
    if (!data) return;
    const rows = [
      ['Rapport comptable BLISS HÔTEL', from, to], ['Indicateur', 'Nombre', 'Montant (XAF)'],
      ['Factures émises', String(summary?.invoicesCount ?? 0), summary?.invoicedAmount ?? '0'],
      ['Paiements enregistrés', String(summary?.paymentsCount ?? 0), summary?.collectedAmount ?? '0'],
      ['Dépenses (service et salaires)', String(summary?.expensesCount ?? 0), summary?.expensesAmount ?? '0'],
      ['Folios ouverts', String(summary?.openFoliosCount ?? 0), summary?.outstandingBalance ?? '0'],
      ['Écart des caisses clôturées', String(summary?.closedCashSessions ?? 0), summary?.cashVariance ?? '0'],
      ['Valeur dépôt principal', String(summary?.inventory.mainValue ? 1 : 0), summary?.inventory.mainValue ?? '0'],
      ['Valeur dépôt ventes', String(summary?.inventory.salesValue ? 1 : 0), summary?.inventory.salesValue ?? '0'],
      ['Achats bar-restaurant période', String(summary?.inventory.purchaseQuantity ?? '0'), summary?.inventory.purchaseAmount ?? '0'],
      ['Produits vendus période', String(summary?.inventory.salesQuantity ?? '0'), '0'],
      ['Pertes période', String(summary?.inventory.lossQuantity ?? '0'), '0'],
      ['Consommations internes période', String(summary?.inventory.internalUseQuantity ?? '0'), '0'],
      ...((summary?.receivablesAging ?? []).map((item, index) => [`Créances ${['0–30 jours', '31–60 jours', '61–90 jours', '+ de 90 jours'][index]}`, String(item.count), item.amount])),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `rapport-comptable-bliss-${from}-${to}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  return <main className="accounting-shell" data-theme={theme}>
    <header className="accounting-header"><div className="accounting-brand"><span><Building2 size={19} /></span><div><strong>BLISS HÔTEL</strong><small>Espace Comptabilité</small></div></div><div className="accounting-account"><span>{name} · Comptable</span><DashboardThemeToggle theme={theme} onToggle={toggleTheme} /></div></header>
    <div className="accounting-layout">
     <aside className="accounting-sidebar"><p className="accounting-sidebar-label">ESPACE COMPTABLE</p><nav className="accounting-sidebar-nav" aria-label="Navigation comptable">
       {navItems.map(({ id, href, label, icon: Icon }) => <Link key={id} href={href} className={section === id || (id === 'overview' && pathname === '/comptabilite') ? 'is-current' : ''} aria-current={section === id ? 'page' : undefined}><Icon size={17} /><span>{label}</span></Link>)}
       <Link href="/salaires"><Wallet size={17} /><span>Salaires</span></Link>
       <p className="accounting-sidebar-label accounting-sidebar-secondary">BAR &amp; RESTAURANT</p>
       <Link href="/comptabilite/depots-restaurant" className={section === 'restaurant-depots' ? 'is-current' : ''} aria-current={section === 'restaurant-depots' ? 'page' : undefined}><ArrowLeftRight size={17} /><span>Dépôts &amp; transferts</span></Link>
       <Link href="/comptabilite/equipe-bar" className={section === 'restaurant-team' ? 'is-current' : ''} aria-current={section === 'restaurant-team' ? 'page' : undefined}><Users size={17} /><span>Équipe bar &amp; resto</span></Link>
       <Link href="/comptabilite/carte-produits" className={pathname === '/comptabilite/carte-produits' ? 'is-current' : ''} aria-current={pathname === '/comptabilite/carte-produits' ? 'page' : undefined}><Utensils size={17} /><span>Carte &amp; produits</span></Link>
       <Link href="/comptabilite/inventaire" className={section === 'inventory' ? 'is-current' : ''} aria-current={section === 'inventory' ? 'page' : undefined}><PackageOpen size={17} /><span>Inventaire</span></Link>
     </nav><div className="accounting-sidebar-user"><span className="accounting-sidebar-user-name">{name}<small>Comptable</small></span><ProfileLauncher name={name} className="accounting-profile-launcher" /><button className="accounting-sidebar-logout" onClick={() => void logout()}><LogOut size={16} /><span>Déconnexion</span></button></div><div className="accounting-sidebar-footer"><span className="accounting-status-dot" />Données actualisées à la demande</div></aside>
     <section className="accounting-content"><div className="accounting-title"><div><p>CONTRÔLE FINANCIER</p><h1>{sectionMeta[section].title}</h1><span>{sectionMeta[section].subtitle}</span></div><div className="accounting-actions"><button className="accounting-refresh" disabled={busy} onClick={() => void load()}><RefreshCw size={15} />Actualiser</button><button className="accounting-refresh" onClick={exportReport} disabled={!data}><Download size={15} />Exporter CSV</button><button className="accounting-refresh" onClick={() => window.print()} disabled={!data}><Printer size={15} />Imprimer</button></div></div>
      <div className="accounting-presets" aria-label="Périodes rapides">{([['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']] as const).map(([value, label]) => <button type="button" key={value} className={periodPreset === value ? 'is-active' : ''} onClick={() => setPreset(value)}>{label}</button>)}</div><form className="accounting-period" onSubmit={(event) => { event.preventDefault(); void load(); }}><CalendarDays size={17} /><label>Du<DateInput min={historyMin} max={today} value={from} onChange={(event) => { setFrom(event.target.value); setPeriodPreset('custom'); }} required /></label><label>Au<DateInput min={historyMin} max={today} value={to} onChange={(event) => { setTo(event.target.value); setPeriodPreset('custom'); }} required /></label><button>Appliquer</button></form>
      {error && <div className="accounting-error" role="alert">{error}</div>}{busy && <p className="accounting-loading">Chargement des données…</p>}
      {section === 'restaurant-depots' && <RestaurantDepots />}
      {section === 'restaurant-team' && <RestaurantTeam />}
      {section === 'inventory' && !summary && <RestaurantStockManager />}
      {summary && section === 'restaurant-overview' && <section className="accounting-panel">
        <div className="accounting-panel-title"><div><p>BAR &amp; RESTAURANT · PÉRIODE SÉLECTIONNÉE</p><h2>Ventes, encaissements et clientèle</h2></div><Utensils size={18} /></div>
        <div className="accounting-restaurant-summary">
          <div><span>Commandes servies</span><strong>{data?.restaurant.servedCount} · {money(data?.restaurant.salesAmount ?? '0')}</strong></div>
          <div><span>Ventes non rejetées</span><strong>{data?.restaurant.orderCount} · {money(data?.restaurant.totalOrderAmount ?? '0')}</strong></div>
          <div><span>Clients logés · ventes servies</span><strong>{data?.restaurant.lodgedSales.orders} · {money(data?.restaurant.lodgedSales.amount ?? '0')}</strong></div>
          <div><span>Clients non logés · ventes servies</span><strong>{data?.restaurant.nonLodgedSales.orders} · {money(data?.restaurant.nonLodgedSales.amount ?? '0')}</strong></div>
          <div><span>Encaissements directs</span><strong>{money(data?.restaurant.paidAmount ?? '0')}</strong></div>
        </div>
        {data?.restaurant.salesByServer.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Serveuse</th><th>Commandes servies</th><th>Ventes</th><th>Encaissements directs</th></tr></thead><tbody>{data.restaurant.salesByServer.map((server) => <tr key={server.name}><td>{server.name}</td><td>{server.served}</td><td>{money(server.sales)}</td><td>{money(server.collected)}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune vente servie sur cette période.</p>}
        {data?.restaurant.orders.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Commande / client</th><th>Articles</th><th>Serveuse</th><th>Statut / paiement</th><th>Montant</th></tr></thead><tbody>{data.restaurant.orders.map((order) => <tr key={order.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(order.createdAt))}</td><td>{order.number} · {order.guestName}<small>{order.room ? `Chambre ${order.room}` : 'Client non logé'}</small></td><td>{order.lines.map((line) => `${line.name} × ${line.quantity}`).join(', ')}</td><td>{order.createdByName}</td><td>{order.status}{order.paidAt && <small>Payé par {order.paidByName} · {order.paymentMethod?.name}</small>}</td><td><strong>{money(order.totalAmount)}</strong></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune commande restaurant sur cette période.</p>}
        <p className="accounting-note">La gestion des dépôts, de l’équipe, de la carte et des comptages se trouve dans les pages dédiées du menu « Bar &amp; restaurant ».</p>
      </section>}
      {summary && section === 'inventory-accounting' && <section className="accounting-panel">
        <div className="accounting-panel-title"><div><p>ÉTAT COMPTABLE · BLISS HÔTEL</p><h2>Inventaire du bar &amp; restaurant</h2></div><PackageOpen size={18} /></div>
        <div className="accounting-inventory-summary">
          <div><span>Valeur dépôt principal</span><strong>{money(summary.inventory.mainValue)}</strong></div>
          <div><span>Valeur dépôt ventes</span><strong>{money(summary.inventory.salesValue)}</strong></div>
          <div><span>Valeur totale</span><strong>{money(summary.inventory.totalValue)}</strong></div>
          <div><span>Stocks à vérifier</span><strong>{summary.inventory.lowStockCount + summary.inventory.uncountedCount}</strong></div>
        </div>
        <div className="accounting-result-grid">
          <div><span>Achats sur la période</span><strong>{money(summary.inventory.purchaseAmount)}</strong><small>{summary.inventory.purchaseQuantity} article(s)</small></div>
          <div><span>Ventes bar</span><strong>{summary.inventory.salesQuantity}</strong><small>quantité débitée</small></div>
          <div><span>Pertes</span><strong>{summary.inventory.lossQuantity}</strong><small>quantité enregistrée</small></div>
          <div><span>Consommation interne</span><strong>{summary.inventory.internalUseQuantity}</strong><small>{summary.inventory.countCount} comptage(s), {summary.inventory.transferCount} mouvement(s) de transfert</small></div>
        </div>
        {inventoryItems.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Produit</th><th>Dépôt principal</th><th>Dépôt ventes</th><th>Prix d’achat</th><th>Valeur en stock</th><th>Comptages période</th></tr></thead><tbody>{inventoryItems.map((item) => {
          const totalQuantity = Number(item.mainQuantity ?? 0) + Number(item.quantity ?? 0);
          return <tr key={item.id}>
            <td><strong>{item.name}</strong>{item.deleted && <small>Produit retiré de la carte</small>}</td>
            <td>{item.mainQuantity ?? '—'} {item.unit ?? ''}</td>
            <td>{item.quantity ?? '—'} {item.unit ?? ''}</td>
            <td>{item.purchasePrice ? money(item.purchasePrice) : '—'}</td>
            <td>{item.purchasePrice ? money((totalQuantity * Number(item.purchasePrice)).toFixed(2)) : '—'}</td>
            <td>{item.counts.length}</td>
          </tr>;
        })}</tbody></table></div> : <p className="accounting-empty">Aucun produit suivi dans l’inventaire comptable.</p>}
        <p className="accounting-note">La valorisation utilise le dernier coût d’achat connu. Consultez « Inventaire » pour enregistrer un comptage physique ou un mouvement.</p>
        <Link className="accounting-refresh accounting-inventory-jump" href="/comptabilite/inventaire"><PackageOpen size={15} />Ouvrir la gestion des stocks</Link>
      </section>}
       {summary && <>{section === 'overview' && <><BusinessActivityExplorer /><div id="accounting-summary" className="accounting-cards">
        <article><ReceiptText /><span>Factures émises</span><strong>{summary.invoicesCount}</strong><small>{money(summary.invoicedAmount)} facturés sur la période</small></article>
        <article><Wallet /><span>Paiements enregistrés</span><strong>{summary.paymentsCount}</strong><small>{money(summary.collectedAmount)} encaissés sur la période</small></article>
        <article><ReceiptText /><span>Dépenses</span><strong>{summary.expensesCount}</strong><small>{money(summary.expensesAmount)} réception et salaires compris</small></article>
        <article><ReceiptText /><span>Soldes ouverts</span><strong>{summary.openFoliosCount}</strong><small>{money(summary.outstandingBalance)} restant à régler</small></article>
        <article><Wallet /><span>Clôtures de caisse</span><strong>{summary.closedCashSessions}</strong><small>Écart net : {money(summary.cashVariance)}</small></article>
        <article><Wallet /><span>Commissions apporteur versées</span><strong>{money(summary.commissions.total)}</strong><small>{summary.commissions.count} commission(s) · sortie de caisse</small></article>
        <article><Wallet /><span>Solde bonus réception</span><strong>{money(data.summary.bonusBalances.reduce((sum, entry) => sum + Number(entry.balance), 0).toFixed(2))}</strong><small>{money(summary.bonuses.total)} gagnés sur la période, commissions exclues</small></article>
       </div>
       <section className="accounting-panel accounting-finance-analysis"><div className="accounting-panel-title"><div><p>ANALYSE FINANCIÈRE · PÉRIODE SÉLECTIONNÉE</p><h2>Résultat opérationnel estimé</h2></div><ChartNoAxesCombined size={18} /></div>
        <div className="accounting-result-hero"><strong className={summary.estimatedOperatingResult !== null && Number(summary.estimatedOperatingResult) < 0 ? 'is-negative' : ''}>{summary.estimatedOperatingResult === null ? 'Données non disponibles' : money(summary.estimatedOperatingResult)}</strong><span>Factures émises − dépenses enregistrées sur la période</span></div>
        <div className="accounting-result-grid"><div><span>Facturé</span><strong>{money(summary.invoicedAmount)}</strong><small>{summary.invoicesCount} facture(s)</small></div><div><span>Encaissé</span><strong>{money(summary.collectedAmount)}</strong><small>{summary.paymentsCount} paiement(s)</small></div><div><span>Dépenses enregistrées</span><strong>{money(summary.expensesAmount)}</strong><small>{summary.expensesCount} mouvement(s)</small></div><div><span>Résultat estimé</span><strong>{summary.estimatedOperatingResult === null ? '—' : money(summary.estimatedOperatingResult)}</strong><small>Hébergement + bar-restaurant</small></div></div>
        {summary.expenseBreakdown.length > 0 && <div className="accounting-expense-breakdown">{summary.expenseBreakdown.map((item) => <div key={item.type}><span>{item.type}</span><strong>{money(item.amount)}</strong><small>{item.count} mouvement(s)</small></div>)}</div>}
        <div className="accounting-result-compare"><span>Facturé période précédente <b>{money(summary.previousInvoiced)}</b></span><span>Encaissé période précédente <b>{money(summary.previousCollected)}</b></span></div>
        <p className="accounting-note">Calcul indicatif : chiffre d’affaires facturé moins les dépenses enregistrées (clôtures de service, commissions apporteur déduites de caisse et bonus de réception versés). Ce n’est pas un bénéfice net certifié : les charges générales et les écritures comptables ne sont pas configurées.</p>
       </section>
       <section className="accounting-panel"><HotelStatsPanel /></section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>BONUS LOGEMENT DE RÉCEPTION · SOLDES ACTUELS</p><h2>{money(data.summary.bonusBalances.reduce((sum, entry) => sum + Number(entry.balance), 0).toFixed(2))} en commissions logement acquises</h2></div><Wallet size={18} /></div>{data.summary.bonusBalances.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Réceptionniste</th><th>Séjours concernés</th><th>Bonus logement acquis</th><th>Bonus logement versée</th><th>Solde bonus</th><th>Versement</th></tr></thead><tbody>{data.summary.bonusBalances.map((entry) => <tr key={entry.id}><td>{entry.name}</td><td>{entry.count}</td><td>{money(entry.earned)}</td><td>{money(entry.paid)}</td><td><strong>{money(entry.balance)}</strong></td><td><BonusPayoutButton userId={entry.id} name={entry.name} balance={entry.balance} onPaid={() => void load()} /></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune commission logement enregistrée.</p>}<p className="accounting-note">Barème séparé de la commission apporteur : 0 jusqu’à 20 000 ; 1 000 de 20 000,01 à 25 000 ; 1 500 de 25 000,01 à 30 000 ; 2 000 de 30 000,01 à 35 000 ; 3 000 de 35 000,01 à 40 000 XAF. La commission apporteur ne diminue pas le bonus logement acquis.</p></section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>ÉTAT DES STOCKS · BAR &amp; RESTAURANT</p><h2>Inventaire</h2></div><PackageOpen size={18} /></div>
        <div className="accounting-inventory-summary">
          <div><span>Dépôt principal · valeur</span><strong>{money(summary.inventory.mainValue)}</strong></div>
          <div><span>Dépôt ventes · valeur</span><strong>{money(summary.inventory.salesValue)}</strong></div>
          <div><span>Achats sur la période</span><strong>{money(summary.inventory.purchaseAmount)}</strong></div>
          <div className={summary.inventory.lowStockCount + summary.inventory.uncountedCount > 0 ? 'has-alert' : ''}><span>À vérifier</span><strong>{summary.inventory.lowStockCount + summary.inventory.uncountedCount} point(s)</strong></div>
        </div>
        <div className="accounting-result-grid">
          <div><span>Achats</span><strong>{summary.inventory.purchaseQuantity}</strong><small>quantité sur la période</small></div>
          <div><span>Ventes bar</span><strong>{summary.inventory.salesQuantity}</strong><small>quantité débitée</small></div>
          <div><span>Pertes</span><strong>{summary.inventory.lossQuantity}</strong><small>{summary.inventory.countCount} comptage(s) · {summary.inventory.transferCount} transfert(s)</small></div>
          <div><span>Consommation interne</span><strong>{summary.inventory.internalUseQuantity}</strong><small>{summary.inventory.lowStockCount} stock(s) faible(s) · {summary.inventory.uncountedCount} non compté(s)</small></div>
        </div>
        <p className="accounting-note">L’état comptable distingue les stocks du dépôt principal et du dépôt ventes. Les achats sont valorisés au prix d’achat connu ; les pertes, consommations internes, ventes et transferts sont suivis par mouvements.</p>
        <Link className="accounting-refresh accounting-inventory-jump" href="/comptabilite/inventaire"><PackageOpen size={15} />Gérer l’inventaire</Link>
       </section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>MOUVEMENTS DE SÉJOUR · PÉRIODE SÉLECTIONNÉE</p><h2>{data.stayEvents.length} check-in(s) / check-out(s)</h2></div><Building2 size={18} /></div>{data.stayEvents.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date et heure</th><th>Type</th><th>Client</th><th>Chambre</th><th>Réservation</th><th>Opérateur</th></tr></thead><tbody>{data.stayEvents.map((event, index) => <tr key={`${event.reference}-${event.kind}-${event.at}-${index}`}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(event.at))}</td><td><span className={`accounting-stock-status is-${event.kind === 'CHECK_IN' ? 'available' : 'uncounted'}`}>{event.kind === 'CHECK_IN' ? 'Check-in' : 'Check-out'}</span>{event.stayType === 'SIESTA' && <small>Sieste</small>}</td><td>{event.client}</td><td>{event.room}</td><td>{event.reference}</td><td>{event.operator}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun check-in ni check-out sur cette période.</p>}<p className="accounting-note">Liste des arrivées et départs enregistrés selon les dates sélectionnées en haut du tableau de bord.</p></section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>DÉPARTS PRÉVUS · CHECK-OUT 12H00</p><h2>{data.scheduledDepartures.length} séjour(s) en cours avec départ sur la période</h2></div><Building2 size={18} /></div>{data.scheduledDepartures.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Départ prévu</th><th>Client</th><th>Chambre</th><th>Réservation</th><th>Type</th></tr></thead><tbody>{data.scheduledDepartures.map((departure) => <tr key={departure.reference}><td><strong>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(departure.departureAt))}</strong></td><td>{departure.client}</td><td>{departure.room}</td><td>{departure.reference}</td><td>{departure.stayType === 'SIESTA' ? 'Sieste' : 'Nuitée(s)'}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun départ prévu sur cette période.</p>}<p className="accounting-note">Séjours en cours dont le départ conventionnel (12h00) tombe sur les dates sélectionnées.</p></section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>ÉTAT DES CHAMBRES · PHOTO ACTUELLE</p><h2>{data.roomBoard.filter((room) => room.status === 'OCCUPIED').length} occupée(s) · {data.roomBoard.filter((room) => room.status === 'AVAILABLE').length} disponible(s) · {data.roomBoard.filter((room) => room.status === 'OUT_OF_SERVICE').length} indisponible(s)</h2></div><Building2 size={18} /></div>{data.roomBoard.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Chambre</th><th>Étage</th><th>Statut</th><th>Occupant</th><th>Départ prévu</th><th>Tarif</th></tr></thead><tbody>{data.roomBoard.map((room) => <tr key={room.id}><td><strong>Ch. {room.number}</strong>{room.stayType === 'SIESTA' && <small>Sieste</small>}</td><td>{room.floor ?? '—'}</td><td><span className={`accounting-stock-status is-${room.status === 'OCCUPIED' ? 'low' : room.status === 'AVAILABLE' ? 'available' : 'empty'}`}>{room.status === 'OCCUPIED' ? 'Occupée' : room.status === 'AVAILABLE' ? 'Disponible' : 'Indisponible'}</span>{room.departureToday && <small>Départ aujourd’hui</small>}</td><td>{room.occupant ?? '—'}</td><td>{room.departureDate ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' }).format(new Date(`${room.departureDate}T00:00:00`)) : '—'}</td><td>{room.rate ? `${money(room.rate)} / nuit` : room.rateMin != null && room.rateMax != null ? (room.rateMin === room.rateMax ? `${money(room.rateMin)} / nuit` : `${money(room.rateMin)} – ${money(room.rateMax)} / nuit`) : '—'}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune chambre active.</p>}<p className="accounting-note">État en temps réel des chambres, indépendamment de la période sélectionnée.</p></section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>DETAIL DES COMMISSIONS · CLIENT ET TELEPHONE</p><h2>{summary.commissionEntries.length} versement(s)</h2></div><Wallet size={18} /></div>{summary.commissionEntries.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Receptionniste</th><th>Beneficiaire de commission · telephone</th><th>Reservation</th><th>Commission</th></tr></thead><tbody>{summary.commissionEntries.map((entry) => <tr key={entry.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(entry.createdAt))}</td><td>{entry.receptionist}</td><td>{entry.clientName}<small>{entry.phone ?? 'Telephone non renseigne'}</small></td><td>{entry.reservation}</td><td><strong>{money(entry.amount)}</strong></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun versement de commission lie a un client sur cette periode.</p>}</section>       <div className="accounting-analytics-grid"><section className="accounting-panel accounting-chart-panel"><div className="accounting-panel-title"><div><p>ÉVOLUTION DE L’ACTIVITÉ</p><h2>Hébergement, facturation et bar-restaurant</h2></div><span>{data.trends.length} période(s)</span></div><RevenueTrendChart data={data.trends} currency="XAF" palette="mono" />{data.trends.length === 0 && <p className="accounting-note">Aucune opération sur cette période. Le graphique se remplira avec les prochaines écritures.</p>}</section>
       <section className="accounting-panel accounting-chart-panel"><div className="accounting-panel-title"><div><p>LECTURE DES FLUX · PÉRIODE SÉLECTIONNÉE</p><h2>Volumes par nature comptable</h2></div><span>XAF</span></div><CockpitBars rows={[
        { label: 'Facturation', value: Number(summary.invoicedAmount), color: 'var(--a-muted)' },
        { label: 'Encaissements', value: Number(summary.collectedAmount), color: 'var(--a-ink)' },
        { label: 'Dépenses', value: Number(summary.expensesAmount), color: 'var(--a-accent)' },
       ]} formatValue={(value) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} /><p className="accounting-chart-note">Ces montants représentent des flux distincts. Ils ne sont ni additionnés ni présentés comme un résultat net.</p></section></div></>}{section === 'receivables' && <><section id="accounting-receivables" className="accounting-panel accounting-aging"><div className="accounting-panel-title"><div><p>CRÉANCES CLIENTS · PHOTO À DATE</p><h2>Ancienneté des soldes ouverts</h2></div><span>Calculée depuis la date de facture</span></div><div className="accounting-aging-grid">{(summary.receivablesAging ?? []).map((bucket, index) => <article key={index}><span>{['0–30 jours', '31–60 jours', '61–90 jours', 'Plus de 90 jours'][index]}</span><strong>{money(bucket.amount)}</strong><small>{bucket.count} folio(s)</small></article>)}</div><p className="accounting-note">Le vieillissement est calculé depuis la date d’émission de la facture (ou la création du folio si aucune facture n’est émise). Il ne constitue pas un échéancier contractuel : aucune date d’échéance n’est enregistrée.</p></section></>}{section === 'payments' && <><div id="accounting-payments" className="accounting-grid"><section className="accounting-panel"><div className="accounting-panel-title"><div><p>ENCAISSEMENTS RÉCENTS</p><h2>Paiements de la période</h2></div></div>{data.recentPayments.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Client / réservation</th><th>Moyen</th><th>Référence</th><th>Montant</th></tr></thead><tbody>{data.recentPayments.map((payment) => <tr key={payment.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(payment.createdAt))}</td><td>{payment.client}<small>{payment.reservation} · opérateur {payment.receivedBy}</small></td><td>{payment.method}</td><td>{payment.reference ?? '—'}</td><td><strong>{money(payment.amount)}</strong></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun paiement enregistré sur cette période.</p>}</section>
       <section className="accounting-panel"><div className="accounting-panel-title"><div><p>CAISSES</p><h2>Clôtures récentes</h2></div></div>{data.cashSessions.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Clôture</th><th>Service / horaires</th><th>Comptable / opérateur</th><th>Espèces théoriques</th><th>Comptées</th><th>Écart</th></tr></thead><tbody>{data.cashSessions.map((session) => <tr key={session.id}><td>{session.closedAt ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(session.closedAt)) : '—'}</td><td>{session.shiftType === 'NIGHT' ? 'Nuit' : session.shiftType === 'DAY' ? 'Jour' : '\u2014'}{session.shiftStartedAt && session.shiftEndedAt && <small>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(session.shiftStartedAt))} - {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(session.shiftEndedAt))}</small>}</td><td>{session.user.name}</td><td>{session.expectedCash ? money(session.expectedCash) : '—'}</td><td>{session.countedAmount ? money(session.countedAmount) : '—'}</td><td>{session.variance ? money(session.variance) : money('0')}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune clôture pour cette période.</p>}</section></div></>}{section === 'expenses' && <><section id="accounting-expenses" className="accounting-panel"><div className="accounting-panel-title"><div><p>DÉPENSES DE SERVICE</p><h2>Dépenses signalées par la réception</h2></div></div>{data.recentExpenses.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Désignation</th><th>Service / opérateur</th><th>Moyen</th><th>Montant</th></tr></thead><tbody>{data.recentExpenses.map((expense) => <tr key={expense.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(expense.createdAt))}</td><td>{expense.description}</td><td>{expense.shiftType === 'DAY' ? 'Jour' : 'Nuit'}<small>{expense.operator}</small></td><td>{expense.method}</td><td><strong>{money(expense.amount)}</strong></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune dépense de service sur cette période.</p>}</section></>}{section === 'restaurant' && <><RestaurantDepots /><RestaurantTeam /><section id="accounting-restaurant" className="accounting-panel"><div className="accounting-panel-title"><div><p>BAR & RESTAURANT · CALCULS DE LA PÉRIODE</p><h2>Ventes, encaissements et clientèle</h2></div><Link className="accounting-refresh accounting-inventory-jump" href="/comptabilite/inventaire"><PackageOpen size={15} />Inventaire quotidien</Link></div><div className="accounting-restaurant-summary"><div><span>Commandes servies</span><strong>{data.restaurant.servedCount} · {money(data.restaurant.salesAmount)}</strong></div><div><span>Ventes non rejetées</span><strong>{data.restaurant.orderCount} · {money(data.restaurant.totalOrderAmount)}</strong></div><div><span>Clients logés · ventes servies</span><strong>{data.restaurant.lodgedSales.orders} · {money(data.restaurant.lodgedSales.amount)}</strong></div><div><span>Clients non logés · ventes servies</span><strong>{data.restaurant.nonLodgedSales.orders} · {money(data.restaurant.nonLodgedSales.amount)}</strong></div><div><span>Encaissements directs</span><strong>{money(data.restaurant.paidAmount)}</strong></div></div><p>Les ventes du restaurant sont séparées des montants facturés et encaissés pour éviter tout double comptage avec les folios des clients logés.</p>{data.restaurant.salesByServer.length > 0 && <div className="accounting-table-wrap"><table><thead><tr><th>Serveuse</th><th>Commandes</th><th>Servies</th><th>Ventes servies</th><th>Encaissements directs</th></tr></thead><tbody>{data.restaurant.salesByServer.map((server) => <tr key={server.name}><td>{server.name}</td><td>{server.orders}</td><td>{server.served}</td><td>{money(server.sales)}</td><td>{money(server.collected)}</td></tr>)}</tbody></table></div>}{data.restaurant.orders.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Commande / client</th><th>Articles</th><th>Serveuse</th><th>Statut / paiement</th><th>Montant</th></tr></thead><tbody>{data.restaurant.orders.map((order) => <tr key={order.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(order.createdAt))}</td><td>{order.number} · {order.guestName}<small>{order.room ? `Chambre ${order.room}` : 'Client non logé'}</small></td><td>{order.lines.map((line) => `${line.name} × ${line.quantity}`).join(', ')}</td><td>{order.createdByName}</td><td>{order.status}{order.paidAt && <small>Payé par {order.paidByName} · {order.paymentMethod?.name}</small>}</td><td><strong>{money(order.totalAmount)}</strong></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucune commande restaurant sur cette période.</p>}</section></>}{section === 'inventory' && <><RestaurantStockManager />
      <section id="bar-inventory" className="accounting-panel accounting-inventory-panel"><div className="accounting-panel-title"><div><p>COMPTAGES · PÉRIODE SÉLECTIONNÉE</p><h2>Historique des inventaires physiques</h2></div><PackageOpen size={19} /></div>
        {inventoryItems.length ? <>
          <div className="accounting-inventory-summary"><div><span>Produits au catalogue</span><strong>{currentInventoryItems.length}</strong></div><div className={lowStockItems ? 'has-alert' : ''}><span>Stocks faibles ou épuisés</span><strong>{lowStockItems}</strong></div><div><span>Comptages enregistrés</span><strong>{countEntriesTotal}</strong></div><div className={uncountedInventory.length ? 'has-alert' : ''}><span>Sans comptage sur la période</span><strong>{uncountedInventory.length}</strong></div></div>
          <p className="accounting-inventory-caption">La période suit les dates sélectionnées en haut du tableau de bord. Les produits sont classés par activité et par catégorie.</p>
          {stockCategoryGroups.map((group) => {
            const groupItems = inventoryItems.filter((item) => group.categories.includes(item.category));
            const groupCounts = inventoryCountEntries.filter(({ item }) => group.categories.includes(item.category));
            const groupUncounted = uncountedInventory.filter((item) => group.categories.includes(item.category));
            if (!groupItems.length) return null;
            return <div className="accounting-panel" key={group.name}>
              <div className="accounting-panel-title"><div><p>INVENTAIRE PHYSIQUE</p><h3>{group.name}</h3></div></div>
              <div className="accounting-table-wrap"><table><thead><tr><th>Date et heure</th><th>Catégorie</th><th>Produit</th><th>Stock compté</th><th>Écart vs précédent</th><th>Compté par</th><th>Observation</th></tr></thead><tbody>{groupCounts.map(({ item, count }) => {
                const quantity = Number(count.quantity);
                const previous = count.previousQuantity === null ? null : Number(count.previousQuantity);
                const difference = previous === null ? null : quantity - previous;
                const state = quantity <= 0 ? 'empty' : item.alertAt !== null && quantity <= Number(item.alertAt) ? 'low' : 'available';
                const label = state === 'empty' ? 'Épuisé' : state === 'low' ? 'Stock faible' : 'Compté';
                return <tr key={`${item.id}-${count.at}`}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(count.at))}</td><td>{stockCategoryLabels[item.category] ?? item.category}</td><td><strong>{item.name}</strong>{item.deleted && <small>Produit supprimé de la carte</small>}</td><td><strong>{count.quantity} {item.unit ?? ''}</strong><small><span className={`accounting-stock-status is-${state}`}>{label}</span></small></td><td>{difference === null ? 'Référence initiale' : <strong className={difference < 0 ? 'accounting-variance-negative' : difference > 0 ? 'accounting-variance-positive' : ''}>{difference > 0 ? '+' : ''}{difference.toFixed(2)} {item.unit ?? ''}</strong>}</td><td>{count.by}</td><td>{count.note ?? '—'}</td></tr>;
              })}{groupUncounted.map((item) => <tr key={`${item.id}-uncounted`}><td>—</td><td>{stockCategoryLabels[item.category] ?? item.category}</td><td><strong>{item.name}</strong></td><td>—</td><td>—</td><td><span className="accounting-stock-status is-uncounted">Non compté sur la période</span></td><td>—</td></tr>)}</tbody></table></div>
            </div>;
          })}
        </> : <p className="accounting-empty">Aucun produit au catalogue. Ajoutez vos produits dans « Carte &amp; produits ».</p>}
      </section></>}
      <p className="accounting-note">Les dépenses déclarées à la clôture des services alimentent cette vue comptable et les dépenses en espèces sont déduites du théorique de caisse. Le rapprochement bancaire reste à configurer.</p></>}
      {section === 'carte' && <RestaurantCatalogManager />}
      {section === 'stats' && <section className="accounting-panel"><HotelStatsPanel /></section>}
      {section === 'clients' && <section id="accounting-clients" className="accounting-panel accounting-clients-panel"><div className="accounting-panel-title"><div><p>FICHES CLIENTS & HISTORIQUE</p><h2>Clients et séjours</h2></div><Building2 size={19} /></div><OwnerClientRecords /></section>}
      {section === 'shift-reports' && <ShiftReportsWorkspace />}
     </section>
    </div>
  </main>;
}
