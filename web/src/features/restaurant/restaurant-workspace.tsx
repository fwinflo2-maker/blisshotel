'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, ClipboardList, LogOut, Menu, Minus, PackageOpen, Plus, Receipt, ShoppingBag, Store, Wallet, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { ProfileLauncher } from '@/components/profile-settings';
import { DashboardThemeToggle, useDashboardTheme } from '@/components/dashboard-theme';
import ShiftReportPrintDialog from '@/features/shift-reports/shift-report-print-dialog';
import type { ShiftReport } from '@/features/shift-reports/types';
import styles from './restaurant-workspace.module.css';

type Panel = 'caisse' | 'vente' | 'commandes' | 'stocks' | 'notifications';
type MenuCategory = 'FOOD' | 'DRINK' | 'BREAKFAST' | 'SOFT_DRINK' | 'JUICE' | 'WATER' | 'BEER' | 'WINE' | 'WHISKY' | 'SPIRIT' | 'COCKTAIL' | 'STARTER' | 'DESSERT' | 'OTHER';
type MenuItem = { id: string; code: string | null; name: string; category: MenuCategory; billingUnit: 'ITEM' | 'ROOM_NIGHT'; price: string; active: boolean };
type ActiveStay = { reservationId: string; reference: string; room: { id: string; number: string }; guestName: string; nights: number; checkOutDate: string };
type OrderStatus = 'PENDING_RECEPTION' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'SERVED' | 'REJECTED';
type RestaurantOrder = { id: string; number: string; source: 'ROOM_SERVICE' | 'RESTAURANT'; status: OrderStatus; guestName: string; createdBy: string; createdByName: string; paidAt: string | null; paymentMethod: { id: string; code: string; name: string } | null; folioLine: { id: string } | null; totalAmount: string; createdAt: string; room: { id: string; number: string } | null; lines: { id: string; name: string; billingUnit: string; quantity: number; lineTotal: string }[] };
type PaymentMethod = { id: string; code: string; name: string };
type StockCountSnapshot = { quantity: string; previousQuantity: string | null; countedBy: string; createdAt: string; note: string | null };
type StockItem = { id: string; name: string; category: MenuCategory; billingUnit: 'ITEM' | 'ROOM_NIGHT'; active: boolean; stockQuantity: string | null; stockUnit: string | null; stockAlertAt: string | null; todayCount: StockCountSnapshot | null };
type CashSession = { id: string; status: 'OPEN' | 'CLOSED'; openingAmount: string; cashReceived: string; expectedCash: string; countedAmount: string | null; variance: string | null; openedAt: string; closedAt: string | null; transactions: { id: string; amount: string; method: string; methodCode: string; description: string | null; createdAt: string }[]; report?: ShiftReport | null };
type ServerNotification = { id: string; message: string; readAt: string | null; createdAt: string };
type Line = { key: number; menuItemId: string; quantity: number };
type SaleMode = 'GUEST_PAY' | 'GUEST_RECEPTION' | 'WALK_IN';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json().catch(() => null) as ({ error?: string } & T) | null;
  if (!response.ok) throw new Error(data?.error ?? `La requête a échoué (HTTP ${response.status}).`);
  if (!data) throw new Error('Réponse vide du serveur.');
  return data;
}

const money = (value: string | number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(Number(value));
const time = (value: string) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const dateTime = (value: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
const isToday = (value: string | null) => Boolean(value) && new Date(value!).toDateString() === new Date().toDateString();

const categoryLabels: Record<MenuCategory, string> = { FOOD: 'Plats', DRINK: 'Boissons', BREAKFAST: 'Petit-déjeuner', SOFT_DRINK: 'Boissons gazeuses', JUICE: 'Jus', WATER: 'Eaux', BEER: 'Bières', WINE: 'Vins', WHISKY: 'Whiskys', SPIRIT: 'Spiritueux', COCKTAIL: 'Cocktails', STARTER: 'Entrées', DESSERT: 'Desserts', OTHER: 'Autres' };
const statusLabels: Record<OrderStatus, string> = { PENDING_RECEPTION: 'En attente réception', CONFIRMED: 'Imputée au folio', PREPARING: 'En préparation', READY: 'Prête', SERVED: 'Servie', REJECTED: 'Refusée' };
const saleModes: { id: SaleMode; title: string; detail: string }[] = [
  { id: 'GUEST_PAY', title: 'Client de l’hôtel · encaissé', detail: 'Le client règle maintenant, dans votre caisse.' },
  { id: 'GUEST_RECEPTION', title: 'Client de l’hôtel · à la réception', detail: 'Envoyé non payé, ajouté au folio de la chambre.' },
  { id: 'WALK_IN', title: 'Client extérieur', detail: 'Non logé à l’hôtel, paiement immédiat.' },
];
const navigation: { id: Panel; label: string; icon: typeof Wallet }[] = [
  { id: 'caisse', label: 'Ma caisse', icon: Wallet },
  { id: 'vente', label: 'Nouvelle vente', icon: ShoppingBag },
  { id: 'commandes', label: 'Commandes', icon: ClipboardList },
  { id: 'stocks', label: 'Comptage du stock', icon: PackageOpen },
  { id: 'notifications', label: 'Notifications', icon: Bell },
];

let lineSeed = 1;
const newLine = (): Line => ({ key: lineSeed++, menuItemId: '', quantity: 1 });

export default function RestaurantWorkspace({ name }: { name: string }) {
  const router = useRouter();
  const { theme, toggleTheme } = useDashboardTheme();
  const [panel, setPanel] = useState<Panel>('caisse');
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [stays, setStays] = useState<ActiveStay[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [cashSession, setCashSession] = useState<CashSession | null>(null);
  const [cashHistory, setCashHistory] = useState<CashSession[]>([]);
  const [notifications, setNotifications] = useState<ServerNotification[]>([]);
  const [reportHotel, setReportHotel] = useState({ name: 'BLISS HOTEL', currency: 'XAF', timezone: 'Africa/Brazzaville' });
  const [report, setReport] = useState<ShiftReport | null>(null);

  const [openingAmount, setOpeningAmount] = useState('');
  const [countedAmount, setCountedAmount] = useState('');

  const [mode, setMode] = useState<SaleMode>('GUEST_PAY');
  const [roomId, setRoomId] = useState('');
  const [roomConfirmed, setRoomConfirmed] = useState(false);
  const [consumedInRoom, setConsumedInRoom] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [received, setReceived] = useState('');

  const [counts, setCounts] = useState<Record<string, { quantity: string; note: string }>>({});
  const countsDate = useRef<string | null>(null);

  const load = useCallback(async () => {
    const [menu, orderData, stayData, stock, cash, notes] = await Promise.allSettled([
      api<{ items: MenuItem[] }>('/api/restaurant/menu'),
      api<{ orders: RestaurantOrder[]; activeStays: ActiveStay[]; paymentMethods: PaymentMethod[] }>('/api/restaurant/orders'),
      api<{ activeStays: ActiveStay[] }>('/api/restaurant/stays'),
      api<{ date: string; items: StockItem[] }>('/api/restaurant/stock'),
      api<{ session: CashSession | null; recent: CashSession[]; hotel: typeof reportHotel }>('/api/restaurant/cash-session'),
      api<{ notifications: ServerNotification[] }>('/api/restaurant/notifications'),
    ]);
    if (menu.status === 'fulfilled') setMenuItems(menu.value.items);
    if (orderData.status === 'fulfilled') {
      setOrders(orderData.value.orders);
      setPaymentMethods(orderData.value.paymentMethods);
      setPaymentMethodId((current) => orderData.value.paymentMethods.some((method) => method.id === current) ? current : orderData.value.paymentMethods.find((method) => method.code === 'CASH')?.id ?? orderData.value.paymentMethods[0]?.id ?? '');
    }
    const activeStays = stayData.status === 'fulfilled' && stayData.value.activeStays.length ? stayData.value.activeStays : orderData.status === 'fulfilled' ? orderData.value.activeStays : null;
    if (activeStays) {
      setStays(activeStays);
      setRoomId((current) => activeStays.some((stay) => stay.room.id === current) ? current : '');
    }
    if (stock.status === 'fulfilled') {
      setStockItems(stock.value.items);
      if (countsDate.current !== stock.value.date) { countsDate.current = stock.value.date; setCounts({}); }
    }
    if (cash.status === 'fulfilled') { setCashSession(cash.value.session); setCashHistory(cash.value.recent); setReportHotel(cash.value.hotel); }
    if (notes.status === 'fulfilled') setNotifications(notes.value.notifications);
    const failure = [menu, orderData, cash].find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') setError(failure.reason instanceof Error ? failure.reason.message : 'Certaines données n’ont pas pu être chargées.');
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => { void load(); }, 0);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load().catch(() => undefined); }, 15000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [load]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true); setError(''); setNotice('');
    try { const message = await action(); if (message) setNotice(message); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Opération impossible.'); }
    finally { setBusy(false); }
  }

  /* ---------- Calculs ---------- */
  const activeMenu = useMemo(() => menuItems.filter((item) => item.active), [menuItems]);
  const stay = stays.find((candidate) => candidate.room.id === roomId) ?? null;
  const isGuest = mode !== 'WALK_IN';
  const paysNow = mode !== 'GUEST_RECEPTION';
  const lineQuantity = (line: Line) => {
    const item = activeMenu.find((candidate) => candidate.id === line.menuItemId);
    return item?.billingUnit === 'ROOM_NIGHT' ? (isGuest ? stay?.nights ?? 1 : 1) : line.quantity;
  };
  const lineTotal = (line: Line) => Number(activeMenu.find((item) => item.id === line.menuItemId)?.price ?? 0) * lineQuantity(line);
  const total = lines.reduce((sum, line) => sum + lineTotal(line), 0);
  const method = paymentMethods.find((candidate) => candidate.id === paymentMethodId) ?? null;
  const isCash = method?.code === 'CASH';
  const receivedValue = received === '' ? total : Number(received);
  const change = isCash ? receivedValue - total : 0;

  const todayOrders = orders.filter((order) => isToday(order.createdAt) && order.status !== 'REJECTED');
  const mine = todayOrders.filter((order) => order.createdByName === name);
  const salesToday = mine.reduce((sum, order) => sum + Number(order.totalAmount), 0);
  const collectedToday = orders.filter((order) => order.createdByName === name && isToday(order.paidAt)).reduce((sum, order) => sum + Number(order.totalAmount), 0);
  const pendingReception = orders.filter((order) => order.status === 'PENDING_RECEPTION');
  const unread = notifications.filter((notification) => !notification.readAt).length;
  const inventory = stockItems.filter((item) => item.billingUnit === 'ITEM' && item.active);
  const countedToday = inventory.filter((item) => item.todayCount).length;

  /* ---------- Actions ---------- */
  function resetSale() {
    setLines([newLine()]); setRoomConfirmed(false); setGuestName(''); setReceived(''); setConsumedInRoom(false);
  }

  function submitSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filled = lines.filter((line) => line.menuItemId);
    if (!filled.length) { setError('Ajoutez au moins un produit.'); return; }
    if (new Set(filled.map((line) => line.menuItemId)).size !== filled.length) { setError('Un même produit apparaît deux fois : augmentez plutôt sa quantité.'); return; }
    if (filled.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99)) { setError('Les quantités doivent être comprises entre 1 et 99.'); return; }
    if (isGuest && !stay) { setError('Choisissez la chambre du client.'); return; }
    if (isGuest && !roomConfirmed) { setError('Confirmez le numéro de chambre avec le client.'); return; }
    if (!isGuest && guestName.trim().length < 2) { setError('Indiquez le nom du client.'); return; }
    if (paysNow && !cashSession) { setError('Ouvrez votre caisse avant d’encaisser.'); setPanel('caisse'); return; }
    if (paysNow && !method) { setError('Choisissez un moyen de paiement.'); return; }
    if (paysNow && isCash && (!Number.isFinite(receivedValue) || receivedValue < total)) { setError('Le montant reçu doit couvrir le total.'); return; }
    const items = filled.map((line) => ({ menuItemId: line.menuItemId, quantity: line.quantity }));
    const payment = paysNow ? { paymentMethodId, ...(isCash ? { receivedAmount: receivedValue } : {}) } : {};
    const body = isGuest
      ? { roomId: stay!.room.id, reservationId: stay!.reservationId, source: consumedInRoom ? 'ROOM_SERVICE' : 'RESTAURANT', settleImmediately: paysNow, items, ...payment }
      : { guestName: guestName.trim(), source: 'RESTAURANT', items, ...payment };
    void run(async () => {
      await api('/api/restaurant/orders', { method: 'POST', body: JSON.stringify(body) });
      resetSale();
      if (mode === 'GUEST_RECEPTION') return `Commande envoyée à la réception pour la chambre ${stay!.room.number}.`;
      return isCash && change > 0 ? `Vente encaissée. Monnaie à rendre : ${money(change)}.` : 'Vente encaissée.';
    });
  }

  function openCash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => { await api('/api/restaurant/cash-session', { method: 'POST', body: JSON.stringify({ amount: Number(openingAmount) }) }); setOpeningAmount(''); return 'Caisse ouverte.'; });
  }

  function closeCash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cashSession) return;
    const variance = Number(countedAmount) - Number(cashSession.expectedCash);
    if (variance !== 0 && !window.confirm(`Écart de ${money(variance)} entre le comptage et le solde théorique. Clôturer quand même ?`)) return;
    void run(async () => {
      const result = await api<{ report: ShiftReport; hotel: typeof reportHotel }>('/api/restaurant/cash-session', { method: 'PATCH', body: JSON.stringify({ sessionId: cashSession.id, countedAmount: Number(countedAmount), shiftType: 'DAY' }) });
      setReport(result.report); setReportHotel(result.hotel); setCountedAmount('');
      return 'Caisse clôturée, rapport de service enregistré.';
    });
  }

  function saveCount(item: StockItem) {
    const draft = counts[item.id];
    if (!draft || draft.quantity === '' || Number(draft.quantity) < 0) { setError(`Indiquez la quantité comptée pour ${item.name}.`); return; }
    void run(async () => {
      await api('/api/restaurant/stock', { method: 'POST', body: JSON.stringify({ menuItemId: item.id, quantity: Number(draft.quantity), note: draft.note }) });
      setCounts((current) => { const next = { ...current }; delete next[item.id]; return next; });
      return `Comptage enregistré pour ${item.name}.`;
    });
  }

  function markRead(notification: ServerNotification) {
    void run(async () => { await api('/api/restaurant/notifications', { method: 'PATCH', body: JSON.stringify({ id: notification.id }) }); });
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/connexion'); router.refresh();
  }

  const current = navigation.find((item) => item.id === panel)!;

  return <div className={styles.shell} data-theme={theme}>
    {menuOpen && <button className={styles.backdrop} aria-label="Fermer le menu" onClick={() => setMenuOpen(false)} />}
    <aside className={`${styles.sidebar} ${menuOpen ? styles.sidebarOpen : ''}`}>
      <div className={styles.brand}><span className={styles.mark}><Store size={16} /></span><div><strong>BLISS HOTEL</strong><small>Caisse bar & restaurant</small></div><button className={styles.close} onClick={() => setMenuOpen(false)} aria-label="Fermer"><X size={18} /></button></div>
      <div className={`${styles.cashState} ${cashSession ? styles.isOpen : ''}`}><i />{cashSession ? `Caisse ouverte · ${time(cashSession.openedAt)}` : 'Caisse fermée'}</div>
      <nav className={styles.nav} aria-label="Navigation caisse">{navigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={panel === id ? styles.active : ''} onClick={() => { setPanel(id); setMenuOpen(false); setError(''); setNotice(''); }}><Icon size={16} /><span>{label}</span>{id === 'notifications' && unread > 0 && <b>{unread}</b>}{id === 'commandes' && pendingReception.length > 0 && <b>{pendingReception.length}</b>}</button>)}</nav>
      <div className={styles.account}><div className={styles.avatar}>{name.slice(0, 1).toLocaleUpperCase('fr-FR')}</div><div><strong>{name}</strong><small>Caissier(ère) Bar-Restaurant</small></div></div>
      <div className={styles.accountActions}><ProfileLauncher name={name} className={styles.ghost} /><button type="button" className={styles.ghost} onClick={() => void logout()}><LogOut size={15} />Déconnexion</button></div>
    </aside>

    <main className={styles.main}>
      <header className={styles.topbar}>
        <button className={styles.burger} onClick={() => setMenuOpen(true)} aria-label="Ouvrir le menu"><Menu size={18} /></button>
        <div className={styles.crumb}><span>Bar & restaurant</span><strong>{current.label}</strong></div>
        <div className={styles.topActions}><DashboardThemeToggle theme={theme} onToggle={toggleTheme} /><button type="button" className={styles.primary} onClick={() => setPanel('vente')}><Plus size={15} />Nouvelle vente</button></div>
      </header>

      <div className={styles.content}>
        {error && <div className={styles.error} role="alert">{error}</div>}
        {notice && <div className={styles.notice} role="status">{notice}</div>}

        {panel === 'caisse' && <>
          <section className={styles.hero}>
            <div><p className={styles.eyebrow}>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full' }).format(new Date())}</p><h1>Bonjour {name.split(' ')[0]}</h1><span>{cashSession ? 'Votre caisse est ouverte. Les ventes payées y sont enregistrées automatiquement.' : 'Ouvrez votre caisse pour commencer le service.'}</span></div>
          </section>
          <section className={styles.kpis}>
            <article><span>Solde espèces théorique</span><strong>{cashSession ? money(cashSession.expectedCash) : '—'}</strong><small>{cashSession ? `Fond ${money(cashSession.openingAmount)} + espèces ${money(cashSession.cashReceived)}` : 'Caisse fermée'}</small></article>
            <article><span>Ventes du jour</span><strong>{money(salesToday)}</strong><small>{mine.length} commande(s)</small></article>
            <article><span>Encaissé aujourd’hui</span><strong>{money(collectedToday)}</strong><small>Tous moyens de paiement</small></article>
            <article><span>En attente réception</span><strong>{pendingReception.length}</strong><small>À imputer aux chambres</small></article>
          </section>
          <div className={styles.split}>
            <section className={styles.card}>
              <div className={styles.cardHead}><div><p>SESSION</p><h2>{cashSession ? 'Clôturer la caisse' : 'Ouvrir la caisse'}</h2></div><Wallet size={18} /></div>
              {cashSession ? <form className={styles.form} onSubmit={closeCash}>
                <label><span>Espèces réellement comptées (FCFA)</span><input type="number" inputMode="numeric" min="0" step="1" required value={countedAmount} onChange={(event) => setCountedAmount(event.target.value)} /></label>
                {countedAmount !== '' && <p className={styles.hint}>Écart : <strong className={Number(countedAmount) - Number(cashSession.expectedCash) < 0 ? styles.bad : styles.good}>{money(Number(countedAmount) - Number(cashSession.expectedCash))}</strong></p>}
                <button type="submit" className={styles.primary} disabled={busy}>Clôturer et éditer le rapport</button>
              </form> : <form className={styles.form} onSubmit={openCash}>
                <label><span>Fond de caisse initial (FCFA)</span><input type="number" inputMode="numeric" min="0" step="1" required value={openingAmount} onChange={(event) => setOpeningAmount(event.target.value)} /></label>
                <button type="submit" className={styles.primary} disabled={busy}>Ouvrir ma caisse</button>
              </form>}
            </section>
            <section className={styles.card}>
              <div className={styles.cardHead}><div><p>{cashSession ? 'SESSION EN COURS' : 'HISTORIQUE'}</p><h2>{cashSession ? 'Encaissements' : 'Dernières clôtures'}</h2></div><Receipt size={18} /></div>
              {cashSession ? (cashSession.transactions.length ? <ul className={styles.list}>{cashSession.transactions.map((transaction) => <li key={transaction.id}><div><strong>{transaction.description ?? 'Encaissement'}</strong><small>{transaction.method} · {time(transaction.createdAt)}</small></div><b>{money(transaction.amount)}</b></li>)}</ul> : <Empty title="Aucun encaissement" detail="Les ventes payées apparaîtront ici." />)
                : cashHistory.filter((session) => session.status === 'CLOSED').length ? <ul className={styles.list}>{cashHistory.filter((session) => session.status === 'CLOSED').map((session) => <li key={session.id}><div><strong>{dateTime(session.closedAt ?? session.openedAt)}</strong><small>Compté {money(session.countedAmount ?? 0)} · écart {money(session.variance ?? 0)}</small></div>{session.report && <button type="button" className={styles.link} onClick={() => setReport(session.report!)}>Rapport</button>}</li>)}</ul> : <Empty title="Aucune clôture" detail="Vos rapports de service apparaîtront ici." />}
            </section>
          </div>
        </>}

        {panel === 'vente' && <form className={styles.sale} onSubmit={submitSale}>
          <section className={styles.card}>
            <div className={styles.cardHead}><div><p>ÉTAPE 1</p><h2>Client</h2></div></div>
            <div className={styles.modes} role="radiogroup" aria-label="Type de vente">{saleModes.map((option) => <button key={option.id} type="button" role="radio" aria-checked={mode === option.id} className={mode === option.id ? styles.modeActive : ''} onClick={() => { setMode(option.id); setRoomConfirmed(false); setError(''); }}><strong>{option.title}</strong><small>{option.detail}</small></button>)}</div>
            {isGuest ? <div className={styles.formGrid}>
              <label><span>Chambre</span><select value={roomId} onChange={(event) => { setRoomId(event.target.value); setRoomConfirmed(false); }} disabled={!stays.length}><option value="">{stays.length ? 'Choisir la chambre' : 'Aucun séjour en cours'}</option>{stays.map((candidate) => <option key={candidate.reservationId} value={candidate.room.id}>Ch. {candidate.room.number} · {candidate.guestName}</option>)}</select></label>
              <label><span>Lieu de consommation</span><select value={consumedInRoom ? 'ROOM' : 'BAR'} onChange={(event) => setConsumedInRoom(event.target.value === 'ROOM')}><option value="BAR">Au bar-restaurant</option><option value="ROOM">En chambre</option></select></label>
              {stay && <label className={styles.check}><input type="checkbox" checked={roomConfirmed} onChange={(event) => setRoomConfirmed(event.target.checked)} />J’ai vérifié avec le client : chambre <strong>{stay.room.number}</strong>, {stay.guestName} (réf. {stay.reference}).</label>}
            </div> : <div className={styles.formGrid}><label><span>Nom du client</span><input value={guestName} maxLength={160} onChange={(event) => setGuestName(event.target.value)} placeholder="Nom et prénom" /></label></div>}
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}><div><p>ÉTAPE 2</p><h2>Produits</h2></div><button type="button" className={styles.ghost} disabled={lines.length >= 30} onClick={() => setLines((current) => [...current, newLine()])}><Plus size={14} />Ajouter</button></div>
            <div className={styles.lines}>{lines.map((line) => {
              const item = activeMenu.find((candidate) => candidate.id === line.menuItemId);
              const stockItem = stockItems.find((candidate) => candidate.id === line.menuItemId);
              const short = stockItem?.stockQuantity !== null && stockItem?.stockQuantity !== undefined && Number(stockItem.stockQuantity) < lineQuantity(line);
              return <div className={styles.line} key={line.key}>
                <select value={line.menuItemId} onChange={(event) => setLines((all) => all.map((candidate) => candidate.key === line.key ? { ...candidate, menuItemId: event.target.value } : candidate))}><option value="">Choisir un produit</option>{Object.entries(categoryLabels).map(([category, label]) => { const group = activeMenu.filter((candidate) => candidate.category === category); return group.length ? <optgroup key={category} label={label}>{group.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} · {money(candidate.price)}</option>)}</optgroup> : null; })}</select>
                {item?.billingUnit === 'ROOM_NIGHT' ? <span className={styles.nights}>{lineQuantity(line)} nuit(s)</span> : <div className={styles.stepper}><button type="button" aria-label="Diminuer" onClick={() => setLines((all) => all.map((candidate) => candidate.key === line.key ? { ...candidate, quantity: Math.max(1, candidate.quantity - 1) } : candidate))}><Minus size={14} /></button><input type="number" min="1" max="99" value={line.quantity} onChange={(event) => setLines((all) => all.map((candidate) => candidate.key === line.key ? { ...candidate, quantity: Math.trunc(Number(event.target.value) || 1) } : candidate))} /><button type="button" aria-label="Augmenter" onClick={() => setLines((all) => all.map((candidate) => candidate.key === line.key ? { ...candidate, quantity: Math.min(99, candidate.quantity + 1) } : candidate))}><Plus size={14} /></button></div>}
                <b>{money(lineTotal(line))}</b>
                <button type="button" className={styles.remove} aria-label="Retirer" disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((candidate) => candidate.key !== line.key))}><X size={14} /></button>
                {short && <small className={styles.warn}>Stock ventes : {Number(stockItem!.stockQuantity)} {stockItem!.stockUnit ?? ''} — insuffisant</small>}
              </div>;
            })}</div>
          </section>

          <aside className={`${styles.card} ${styles.checkout}`}>
            <div className={styles.cardHead}><div><p>ÉTAPE 3</p><h2>{paysNow ? 'Encaissement' : 'Envoi à la réception'}</h2></div></div>
            <div className={styles.total}><span>Total</span><strong>{money(total)}</strong></div>
            {paysNow ? <>
              <div className={styles.methods}>{paymentMethods.map((candidate) => <button key={candidate.id} type="button" className={paymentMethodId === candidate.id ? styles.methodActive : ''} onClick={() => setPaymentMethodId(candidate.id)}>{candidate.name}</button>)}</div>
              {isCash && <label className={styles.field}><span>Montant reçu (FCFA)</span><input type="number" inputMode="numeric" min={total} step="1" placeholder={String(total)} value={received} onChange={(event) => setReceived(event.target.value)} /></label>}
              {isCash && <div className={styles.change}><span>Monnaie à rendre</span><strong className={change < 0 ? styles.bad : ''}>{money(Math.max(0, change))}</strong></div>}
              {!cashSession && <p className={styles.hint}>Votre caisse est fermée. <button type="button" className={styles.link} onClick={() => setPanel('caisse')}>Ouvrir la caisse</button></p>}
            </> : <p className={styles.hint}>La commande est transmise non payée. La réception la valide et l’ajoute au folio de la chambre {stay?.room.number ?? ''} ; le client la règle à son départ.</p>}
            <button type="submit" className={`${styles.primary} ${styles.wide}`} disabled={busy || total <= 0}>{busy ? 'Enregistrement…' : paysNow ? `Encaisser ${money(total)}` : 'Envoyer à la réception'}</button>
          </aside>
        </form>}

        {panel === 'commandes' && <section className={styles.card}>
          <div className={styles.cardHead}><div><p>SERVICE</p><h2>Commandes récentes</h2></div><ClipboardList size={18} /></div>
          {orders.length ? <div className={styles.tableWrap}><table><thead><tr><th>Commande</th><th>Client</th><th>Produits</th><th>Paiement</th><th>Statut</th><th className={styles.right}>Montant</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id}>
            <td><strong>{order.number}</strong><small>{dateTime(order.createdAt)}</small></td>
            <td>{order.room ? <><strong>Ch. {order.room.number}</strong><small>{order.guestName}</small></> : <><strong>{order.guestName}</strong><small>Client extérieur</small></>}</td>
            <td>{order.lines.map((line) => <small key={line.id}>{line.name} × {line.quantity}</small>)}</td>
            <td>{order.paidAt ? order.paymentMethod?.name ?? 'Payé' : order.folioLine ? 'Folio chambre' : '—'}</td>
            <td><span className={`${styles.badge} ${styles[`s_${order.status}`] ?? ''}`}>{statusLabels[order.status]}</span></td>
            <td className={styles.right}><strong>{money(order.totalAmount)}</strong></td>
          </tr>)}</tbody></table></div> : <Empty title="Aucune commande" detail="Vos ventes apparaîtront ici." />}
        </section>}

        {panel === 'stocks' && <section className={styles.card}>
          <div className={styles.cardHead}><div><p>INVENTAIRE DU JOUR · {countedToday} / {inventory.length}</p><h2>Comptage du dépôt ventes</h2></div><PackageOpen size={18} /></div>
          <div className={styles.progress}><span style={{ width: `${inventory.length ? Math.round((countedToday / inventory.length) * 100) : 0}%` }} /></div>
          {inventory.length ? <div className={styles.tableWrap}><table><thead><tr><th>Produit</th><th>Stock théorique</th><th>Comptage du jour</th><th>Quantité comptée</th><th>Observation</th><th /></tr></thead><tbody>{inventory.map((item) => {
            const draft = counts[item.id] ?? { quantity: '', note: '' };
            const low = item.stockQuantity !== null && (Number(item.stockQuantity) <= 0 || (item.stockAlertAt !== null && Number(item.stockQuantity) <= Number(item.stockAlertAt)));
            return <tr key={item.id}>
              <td><strong>{item.name}</strong><small>{categoryLabels[item.category]}</small></td>
              <td>{item.stockQuantity === null ? <span className={styles.badge}>Non suivi</span> : <span className={`${styles.badge} ${low ? styles.s_REJECTED : styles.s_SERVED}`}>{Number(item.stockQuantity)} {item.stockUnit ?? ''}</span>}</td>
              <td>{item.todayCount ? <small>{Number(item.todayCount.quantity)} à {time(item.todayCount.createdAt)}</small> : <small>À faire</small>}</td>
              <td><input className={styles.cell} type="number" min="0" step="0.01" value={draft.quantity} onChange={(event) => setCounts((all) => ({ ...all, [item.id]: { ...draft, quantity: event.target.value } }))} /></td>
              <td><input className={styles.cell} maxLength={500} value={draft.note} onChange={(event) => setCounts((all) => ({ ...all, [item.id]: { ...draft, note: event.target.value } }))} /></td>
              <td><button type="button" className={styles.ghost} disabled={busy || draft.quantity === ''} onClick={() => saveCount(item)}>Enregistrer</button></td>
            </tr>;
          })}</tbody></table></div> : <Empty title="Aucun produit suivi" detail="Le comptable configure les produits et les stocks." />}
        </section>}

        {panel === 'notifications' && <section className={styles.card}>
          <div className={styles.cardHead}><div><p>SUIVI</p><h2>Notifications</h2></div><Bell size={18} /></div>
          {notifications.length ? <ul className={styles.list}>{notifications.map((notification) => <li key={notification.id} className={notification.readAt ? styles.read : ''}><div><strong>{notification.message}</strong><small>{dateTime(notification.createdAt)}</small></div>{!notification.readAt && <button type="button" className={styles.link} onClick={() => markRead(notification)}>Marquer lue</button>}</li>)}</ul> : <Empty title="Aucune notification" detail="La réception vous informe ici des commandes validées ou refusées." />}
        </section>}
      </div>
      {report && <ShiftReportPrintDialog report={report} hotel={reportHotel} close={() => setReport(null)} />}
    </main>
  </div>;
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return <div className={styles.empty}><ClipboardList size={18} /><strong>{title}</strong><p>{detail}</p></div>;
}
