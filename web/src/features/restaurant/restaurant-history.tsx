'use client';

import { DateInput } from '@/components/date-input';
import { FormEvent, useEffect, useState } from 'react';
import { Activity, ClipboardList, PackageOpen, ReceiptText, Users, Wallet } from 'lucide-react';
import styles from '../reception-history/reception-history.module.css';

type Staff = { id: string; name: string; email: string; active: boolean; role: { code: string; name: string } };
type StaffSummary = { id: string; name: string; email: string; active: boolean; role: string; orders: number; sales: string; collections: number; collected: string; cashSessions: number; closedCashSessions: number; stockMovements: number; operations: number };
type Tab = 'summary' | 'orders' | 'collections' | 'cash' | 'stock' | 'activity';

type OrderRecord = { id: string; number: string; source: string; status: string; guestName: string; roomNumber: string | null; totalAmount: string; createdByName: string; paidByName: string | null; paymentMethod: string | null; createdAt: string; paidAt: string | null };
type CollectionRecord = { id: string; number: string; guestName: string; roomNumber: string | null; amount: string; method: string; collectedBy: string; collectedAt: string | null };
type CashRecord = { id: string; staffName: string; status: string; openedAt: string; closedAt: string | null; openingAmount: string; expectedCash: string | null; countedAmount: string | null; variance: string | null };
type StockRecord = { id: string; itemName: string; type: string; quantity: string; stockUnit: string | null; previousQuantity: string | null; resultingQuantity: string | null; note: string | null; createdByName: string; createdAt: string };
type ActivityRecord = { id: string; actor: string; action: string; result: string; targetId: string | null; details: unknown; createdAt: string };

const tabs: { id: Tab; label: string; icon: typeof Users }[] = [
  { id: 'summary', label: 'Synthèse', icon: Activity },
  { id: 'orders', label: 'Commandes', icon: ClipboardList },
  { id: 'collections', label: 'Encaissements', icon: ReceiptText },
  { id: 'cash', label: 'Caisses', icon: Wallet },
  { id: 'stock', label: 'Stocks', icon: PackageOpen },
  { id: 'activity', label: 'Opérations', icon: Activity },
];

const orderLabels: Record<string, string> = {
  PENDING_RECEPTION: 'À confirmer en réception',
  CONFIRMED: 'Confirmée',
  PREPARING: 'En préparation',
  READY: 'Prête',
  SERVED: 'Servie',
  REJECTED: 'Refusée',
};
const stockLabels: Record<string, string> = {
  SUPPLY: 'Approvisionnement',
  SALE: 'Vente',
  LOSS: 'Perte',
  INTERNAL_USE: 'Consommation interne',
  ADJUSTMENT: 'Ajustement',
  COUNT: 'Inventaire physique',
  REVERSAL: 'Annulation',
};

function readableAction(action: string) {
  const labels: Record<string, string> = {
    RESTAURANT_ORDER_CREATE: 'Création d’une commande',
    RESTAURANT_ORDER_CONFIRM: 'Confirmation d’une commande',
    RESTAURANT_ORDER_REJECT: 'Refus d’une commande',
    RESTAURANT_ORDER_READ: 'Lecture d’une commande',
    RESTAURANT_ORDER_CONFIRMED: 'Commande confirmée',
    RESTAURANT_ORDER_PREPARING: 'Commande en préparation',
    RESTAURANT_ORDER_READY: 'Commande prête',
    RESTAURANT_ORDER_SERVED: 'Commande servie',
    RESTAURANT_CHARGE_TO_UNPAID_INVOICE: 'Ajout à un folio non payé',
    RESTAURANT_CASH_OPEN: 'Ouverture de caisse',
    RESTAURANT_CASH_CLOSE: 'Clôture de caisse',
    RESTAURANT_STOCK_COUNT: 'Inventaire physique',
    RESTAURANT_STOCK_SUPPLY: 'Approvisionnement',
    RESTAURANT_STOCK_LOSS: 'Déclaration d’une perte',
    RESTAURANT_STOCK_INTERNAL_USE: 'Consommation interne',
    RESTAURANT_STOCK_ADJUSTMENT: 'Ajustement de stock',
    RESTAURANT_STOCK_REVERSAL: 'Annulation de mouvement',
    RESTAURANT_SERVER_CREATE: 'Création d’un compte de service',
  };
  return labels[action] ?? action.replace(/^RESTAURANT_/, '').toLocaleLowerCase('fr-FR').replaceAll('_', ' ').replace(/^./, (character) => character.toLocaleUpperCase('fr-FR'));
}

function readableResult(result: string) {
  return result === 'SUCCESS' ? 'Succès' : result === 'FAILURE' ? 'Échec' : result === 'PENDING' ? 'En attente' : result;
}

function money(value: string | null, currency: string) {
  return value === null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value));
}

function dateTime(value: string | null, timezone: string) {
  return value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value)) : '—';
}

export default function RestaurantHistory() {
  const [data, setData] = useState<{ hotel: { currency: string; timezone: string }; period: { from: string; to: string }; staff: Staff[]; summary: StaffSummary[]; tab: Tab; records: unknown[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } } | null>(null);
  const [tab, setTab] = useState<Tab>('summary');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState({ from: '', to: '', staffId: '' });
  const [filters, setFilters] = useState({ from: '', to: '', staffId: '' });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ tab, page: String(page) });
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.staffId) params.set('staffId', filters.staffId);
    void (async () => {
      setBusy(true);
      setError('');
      try {
        const response = await fetch(`/api/admin/restaurant-history?${params}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result) throw new Error(result?.error ?? 'Impossible de charger l’historique Bar-Restaurant.');
        if (!controller.signal.aborted) {
          setData(result);
          setDraft((current) => ({ from: current.from || result.period.from, to: current.to || result.period.to, staffId: current.staffId }));
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Impossible de charger l’historique Bar-Restaurant.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [filters, page, tab]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draft });
  }

  function selectTab(next: Tab) {
    setTab(next);
    setPage(1);
  }

  return <div className={styles.workspace}>
    <header className={styles.heading}>
      <div><p>PERSONNEL · BAR-RESTAURANT</p><h2>Historique du service Bar-Restaurant</h2><span>Commandes, encaissements, caisses, stocks et opérations attribués à chaque caissier(ère).</span></div>
      <ClipboardList size={21} />
    </header>
    <form className={styles.filters} onSubmit={applyFilters}>
      <label>Du<DateInput value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
      <label>Au<DateInput value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
      <label>Personnel<select value={draft.staffId} onChange={(event) => setDraft({ ...draft, staffId: event.target.value })}><option value="">Tout le personnel</option>{(data?.staff ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}{person.active ? '' : ' · compte inactif'}</option>)}</select></label>
      <button type="submit" disabled={busy}>Appliquer les filtres</button>
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && <p className={styles.loading} role="status">Chargement de l’historique…</p>}
    {data?.tab === tab && <>
      <nav className={styles.tabs} aria-label="Historique Bar-Restaurant">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? styles.selected : ''} onClick={() => selectTab(id)}><Icon size={15} />{label}</button>)}</nav>
      <section className={styles.panel}>
        <div className={styles.panelHeading}><div><p>{tabs.find((item) => item.id === tab)?.label}</p><h3>Historique du personnel Bar-Restaurant{tab !== 'summary' ? ` · ${data.pagination.total} enregistrement(s)` : ''}</h3></div><span>{data.period.from} – {data.period.to}</span></div>
        {tab === 'summary' && (data.summary.length ? <div className={styles.tableWrap}><table><thead><tr><th>Serveur(e) / responsable</th><th>Statut</th><th>Fonction</th><th>Commandes</th><th>Ventes servies</th><th>Encaissements</th><th>Caisses</th><th>Mouvements stock</th><th>Opérations</th></tr></thead><tbody>{data.summary.map((person) => <tr key={person.id}><td><strong>{person.name}</strong><small>{person.email}</small></td><td>{person.active ? 'Actif' : 'Inactif'}</td><td>{person.role}</td><td>{person.orders}</td><td><strong>{money(person.sales, data.hotel.currency)}</strong></td><td>{person.collections} · {money(person.collected, data.hotel.currency)}</td><td>{person.closedCashSessions} clôturée(s) / {person.cashSessions}</td><td>{person.stockMovements}</td><td>{person.operations}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>Aucun membre du personnel Bar-Restaurant disponible.</p>)}
        {tab === 'orders' && <OrdersTable records={data.records as OrderRecord[]} currency={data.hotel.currency} timezone={data.hotel.timezone} />}
        {tab === 'collections' && <CollectionsTable records={data.records as CollectionRecord[]} currency={data.hotel.currency} timezone={data.hotel.timezone} />}
        {tab === 'cash' && <CashTable records={data.records as CashRecord[]} currency={data.hotel.currency} timezone={data.hotel.timezone} />}
        {tab === 'stock' && <StockTable records={data.records as StockRecord[]} timezone={data.hotel.timezone} />}
        {tab === 'activity' && <ActivityTable records={data.records as ActivityRecord[]} timezone={data.hotel.timezone} />}
        {tab !== 'summary' && data.pagination.total > 0 && <div className={styles.pagination}><span>Page {data.pagination.page} sur {data.pagination.totalPages}</span><div><button type="button" disabled={busy || page <= 1} onClick={() => setPage((current) => current - 1)}>Précédent</button><button type="button" disabled={busy || page >= data.pagination.totalPages} onClick={() => setPage((current) => current + 1)}>Suivant</button></div></div>}
      </section>
    </>}
  </div>;
}

function OrdersTable({ records, currency, timezone }: { records: OrderRecord[]; currency: string; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucune commande enregistrée sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Commande</th><th>Client</th><th>Chambre</th><th>Statut</th><th>Montant</th><th>Enregistrée par</th><th>Date</th><th>Encaissement</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td><strong>{item.number}</strong><small>{item.source === 'ROOM_SERVICE' ? 'Service en chambre' : 'Service au restaurant'}</small></td><td>{item.guestName}</td><td>{item.roomNumber ? `Ch. ${item.roomNumber}` : 'Client non logé'}</td><td>{orderLabels[item.status] ?? item.status}</td><td><strong>{money(item.totalAmount, currency)}</strong></td><td>{item.createdByName}</td><td>{dateTime(item.createdAt, timezone)}</td><td>{item.paidAt ? `${item.paidByName ?? 'Personnel inconnu'} · ${item.paymentMethod ?? '—'} · ${dateTime(item.paidAt, timezone)}` : 'Non encaissée'}</td></tr>)}</tbody></table></div>;
}

function CollectionsTable({ records, currency, timezone }: { records: CollectionRecord[]; currency: string; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucun encaissement attribué sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Commande</th><th>Client</th><th>Chambre</th><th>Personnel</th><th>Moyen</th><th>Montant</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{dateTime(item.collectedAt, timezone)}</td><td><strong>{item.number}</strong></td><td>{item.guestName}</td><td>{item.roomNumber ? `Ch. ${item.roomNumber}` : 'Client non logé'}</td><td>{item.collectedBy}</td><td>{item.method}</td><td><strong>{money(item.amount, currency)}</strong></td></tr>)}</tbody></table></div>;
}

function CashTable({ records, currency, timezone }: { records: CashRecord[]; currency: string; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucune caisse enregistrée sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Personnel</th><th>État</th><th>Ouverture</th><th>Clôture</th><th>Fond</th><th>Théorique</th><th>Compté</th><th>Écart</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{item.staffName}</td><td>{item.status === 'CLOSED' ? 'Clôturée' : 'Ouverte'}</td><td>{dateTime(item.openedAt, timezone)}</td><td>{dateTime(item.closedAt, timezone)}</td><td>{money(item.openingAmount, currency)}</td><td>{money(item.expectedCash, currency)}</td><td>{money(item.countedAmount, currency)}</td><td>{money(item.variance, currency)}</td></tr>)}</tbody></table></div>;
}

function StockTable({ records, timezone }: { records: StockRecord[]; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucun mouvement de stock attribué sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Produit</th><th>Mouvement</th><th>Quantité</th><th>Avant → après</th><th>Personnel</th><th>Note</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{dateTime(item.createdAt, timezone)}</td><td><strong>{item.itemName}</strong></td><td>{stockLabels[item.type] ?? item.type}</td><td>{item.quantity} {item.stockUnit ?? ''}</td><td>{item.previousQuantity ?? '—'} → {item.resultingQuantity ?? '—'}</td><td>{item.createdByName}</td><td>{item.note ?? '—'}</td></tr>)}</tbody></table></div>;
}

function ActivityTable({ records, timezone }: { records: ActivityRecord[]; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucune opération Bar-Restaurant journalisée sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Personnel</th><th>Opération</th><th>Résultat</th><th>Élément concerné</th><th>Détails</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{dateTime(item.createdAt, timezone)}</td><td>{item.actor}</td><td>{readableAction(item.action)}</td><td>{readableResult(item.result)}</td><td>{item.targetId ?? '—'}</td><td><details><summary>Afficher</summary><pre>{JSON.stringify(item.details, null, 2)}</pre></details></td></tr>)}</tbody></table></div>;
}
