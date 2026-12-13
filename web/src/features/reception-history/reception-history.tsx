'use client';

import { DateInput } from '@/components/date-input';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Activity, CalendarDays, ClipboardList, CreditCard, FileText, Users, Wallet } from 'lucide-react';
import styles from './reception-history.module.css';

type StaffSummary = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  clientsCreated: number;
  reservationsCreated: number;
  receiptsCount: number;
  revenue: string;
  cashSessions: number;
  closedCashSessions: number;
  shiftReports: number;
  operations: number;
};

type ClientRecord = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  address: string | null;
  idType: string | null;
  idNumber: string | null;
  idDocumentName: string | null;
  notes: string | null;
  createdAt: string;
  registeredBy: string;
  reservationCount: number;
};

type ReservationRecord = {
  id: string;
  reference: string;
  status: string;
  checkInDate: string;
  checkOutDate: string;
  clientName: string;
  clientPhone: string | null;
  roomNumber: string | null;
  adults: number;
  children: number;
  nightlyRate: string;
  totalAmount: string;
  createdAt: string;
  receptionist: string;
};

type ReceiptRecord = {
  id: string;
  type: string;
  createdAt: string;
  receptionist: string;
  amount: string;
  method: string;
  reference: string;
  clientName: string;
  roomNumber: string | null;
  description: string | null;
};

type CashRecord = {
  id: string;
  receptionist: string;
  status: string;
  shiftType: string | null;
  openedAt: string;
  closedAt: string | null;
  openingAmount: string;
  expectedCash: string | null;
  countedAmount: string | null;
  variance: string | null;
};

type ReportRecord = {
  id: string;
  receptionist: string;
  shiftDate: string;
  shiftType: string;
  startedAt: string;
  endedAt: string;
  summary: unknown;
  incidentNotes: string | null;
  handoverNotes: string | null;
  expenseCount: number;
  expenseTotal: string;
};

type ActivityRecord = {
  id: string;
  actor: string;
  action: string;
  result: string;
  targetId: string | null;
  details: unknown;
  createdAt: string;
};

type HistoryRecord = ClientRecord | ReservationRecord | ReceiptRecord | CashRecord | ReportRecord | ActivityRecord;
type HistoryTab = 'summary' | 'clients' | 'reservations' | 'receipts' | 'cash' | 'reports' | 'activity';
type Filters = { from: string; to: string; receptionistId: string };
type HistoryData = {
  hotel: { currency: string; timezone: string };
  period: { from: string; to: string };
  receptionists: { id: string; name: string; email: string; active: boolean }[];
  staff: StaffSummary[];
  tab: HistoryTab;
  records: HistoryRecord[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

const tabs: { id: HistoryTab; label: string; icon: typeof Users; description: string }[] = [
  { id: 'summary', label: 'Synthèse', icon: Activity, description: 'Synthèse de l’activité attribuée à chaque réceptionniste.' },
  { id: 'receipts', label: 'Recettes', icon: CreditCard, description: 'Paiements de réception et encaissements directs du restaurant, classés par date d’encaissement.' },
  { id: 'clients', label: 'Clients enregistrés', icon: Users, description: 'Clients classés selon leur date d’enregistrement.' },
  { id: 'reservations', label: 'Réservations', icon: CalendarDays, description: 'Séjours classés selon leur date d’arrivée.' },
  { id: 'cash', label: 'Caisses', icon: Wallet, description: 'Sessions de caisse classées selon leur date d’ouverture.' },
  { id: 'reports', label: 'Rapports de service', icon: FileText, description: 'Rapports classés selon leur date de service.' },
  { id: 'activity', label: 'Opérations', icon: ClipboardList, description: 'Actions de réception enregistrées dans le journal d’audit.' },
];

function money(value: string | null, currency: string) {
  return value === null
    ? '—'
    : new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value) || 0);
}

function dateTime(value: string | null, timezone: string) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value));
}

function readableAction(action: string) {
  const labels: Record<string, string> = {
    RECEPTION_CLIENT_CREATE: 'Création d’un client',
    RECEPTION_CLIENT_UPDATE: 'Modification d’une fiche client',
    RECEPTION_CLIENT_ID_DOCUMENT_SET: 'Ajout d’une pièce d’identité',
    RECEPTION_RESERVATION_CREATE: 'Création d’une réservation',
    RECEPTION_RESERVATION_CONFIRM: 'Confirmation d’une réservation',
    RECEPTION_RESERVATION_CANCEL: 'Annulation d’une réservation',
    RECEPTION_RESERVATION_UPDATE: 'Modification d’une réservation',
    RECEPTION_STAY_OCCUPANTS_UPDATE: 'Modification des occupants',
    RECEPTION_STAY_EXTEND: 'Prolongation du séjour',
    RECEPTION_ROOM_MOVE: 'Changement de chambre',
    RECEPTION_STAY_CHECK_IN: 'Arrivée / enregistrement du client',
    RECEPTION_STAY_CHECK_IN_CORRECTED: 'Correction de l’arrivée',
    RECEPTION_STAY_CHECK_OUT: 'Départ du client',
    RECEPTION_PAYMENT_COLLECT: 'Encaissement sur un folio',
    RECEPTION_PAYMENT_DIRECT: 'Paiement direct',
    RECEPTION_COMMISSION_GROUPED: 'Commission groupée',
    RECEPTION_FOLIO_CORRECTION: 'Correction de montant',
    RECEPTION_FOLIO_SERVICE_ADD: 'Ajout d’une prestation au folio',
    RECEPTION_INVOICE_ISSUE: 'Émission d’une facture',
    RECEPTION_CASH_SESSION_OPEN: 'Ouverture de caisse',
    RECEPTION_CASH_SESSION_CLOSE: 'Clôture de caisse',
    RECEPTION_SHIFT_REPORT_CREATE: 'Création du rapport de service',
    RECEPTIONIST_ROOM_BLOCK: 'Blocage d’une chambre',
    RECEPTIONIST_ROOM_RELEASE: 'Remise en service d’une chambre',
  };
  return labels[action] ?? action
    .replace(/^(RECEPTION|RECEPTIONIST)_/, '')
    .toLocaleLowerCase('fr-FR')
    .replaceAll('_', ' ')
    .replace(/^./, (character) => character.toLocaleUpperCase('fr-FR'));
}

function readableResult(result: string) {
  if (result === 'SUCCESS') return 'Succès';
  if (result === 'FAILURE') return 'Échec';
  if (result === 'PENDING') return 'En attente';
  return result;
}

export default function ReceptionHistory() {
  const [data, setData] = useState<HistoryData | null>(null);
  const [draft, setDraft] = useState<Filters>({ from: '', to: '', receptionistId: '' });
  const [filters, setFilters] = useState<Filters>({ from: '', to: '', receptionistId: '' });
  const [tab, setTab] = useState<HistoryTab>('summary');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [cancellationBusy, setCancellationBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ tab, page: String(page) });
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.receptionistId) params.set('receptionistId', filters.receptionistId);

    async function load() {
      setBusy(true);
      setError('');
      try {
        const response = await fetch(`/api/admin/reception-history?${params}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json().catch(() => null) as (HistoryData & { error?: string }) | null;
        if (!response.ok || !result) throw new Error(result?.error ?? 'Impossible de charger l’historique de la réception.');
        if (controller.signal.aborted) return;
        setData(result);
        setDraft((current) => ({
          ...current,
          from: current.from || result.period.from,
          to: current.to || result.period.to,
        }));
      } catch (reason) {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : 'Impossible de charger l’historique de la réception.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [filters, page, tab, reloadKey]);

  const summary = useMemo(() => (data?.staff ?? []).reduce((total, staff) => ({
    clients: total.clients + staff.clientsCreated,
    reservations: total.reservations + staff.reservationsCreated,
    receipts: total.receipts + staff.receiptsCount,
    revenue: total.revenue + Number(staff.revenue),
  }), { clients: 0, reservations: 0, receipts: 0, revenue: 0 }), [data?.staff]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draft });
  }

  function selectTab(nextTab: HistoryTab) {
    setTab(nextTab);
    setPage(1);
  }

  async function cancelReservation(reservation: ReservationRecord) {
    if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) return;
    if (!window.confirm(`Annuler la réservation ${reservation.reference} ? Cette action ne supprime pas l’historique.`)) return;
    setCancellationBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/reception/reservations/${reservation.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? 'Impossible d’annuler cette réservation.');
      setReloadKey((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible d’annuler cette réservation.');
    } finally {
      setCancellationBusy(false);
    }
  }

  const activeTab = tabs.find((item) => item.id === tab)!;

  return <div className={styles.workspace}>
    <header className={styles.heading}>
      <div><p>PERSONNEL · RÉCEPTION</p><h2>Historique des recettes et des opérations</h2><span>Retrouvez les recettes, clients, séjours et activités attribués à chaque réceptionniste.</span></div>
      <Activity size={21} />
    </header>

    <form className={styles.filters} onSubmit={applyFilters}>
      <label>Du<DateInput value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
      <label>Au<DateInput value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
      <label>Réceptionniste<select value={draft.receptionistId} onChange={(event) => setDraft({ ...draft, receptionistId: event.target.value })}><option value="">Tous les réceptionnistes</option>{(data?.receptionists ?? []).map((user) => <option key={user.id} value={user.id}>{user.name}{user.active ? '' : ' · compte inactif'}</option>)}</select></label>
      <button type="submit" disabled={busy}>Appliquer les filtres</button>
    </form>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && <p className={styles.loading} role="status">Chargement de l’historique…</p>}

    {data?.tab === tab && <>
      <div className={styles.metrics}>
        <article><span>Recettes encaissées</span><strong>{money(summary.revenue.toFixed(2), data.hotel.currency)}</strong><small>{summary.receipts} encaissement(s)</small></article>
        <article><span>Clients enregistrés</span><strong>{summary.clients.toLocaleString('fr-FR')}</strong><small>Attribués aux réceptionnistes</small></article>
        <article><span>Réservations</span><strong>{summary.reservations.toLocaleString('fr-FR')}</strong><small>Selon la date d’arrivée</small></article>
        <article><span>Équipe suivie</span><strong>{data.staff.length.toLocaleString('fr-FR')}</strong><small>Réceptionniste(s) sur la période</small></article>
      </div>

      <nav className={styles.tabs} aria-label="Historique réception">
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? styles.selected : ''} onClick={() => selectTab(id)}><Icon size={15} />{label}</button>)}
      </nav>
      <section className={styles.panel}>
        <div className={styles.panelHeading}><div><p>{activeTab.description}</p><h3>{activeTab.label}{tab !== 'summary' ? ` · ${data.pagination.total} enregistrement(s)` : ''}</h3></div><span>{data.period.from} – {data.period.to}</span></div>

        {tab === 'summary' && (data.staff.length ? <div className={styles.tableWrap}><table><thead><tr><th>Réceptionniste</th><th>Statut</th><th>Clients</th><th>Réservations</th><th>Encaissements</th><th>Recettes</th><th>Caisses</th><th>Rapports</th><th>Opérations</th></tr></thead><tbody>{data.staff.map((person) => <tr key={person.id}><td><strong>{person.name}</strong><small>{person.email}</small></td><td>{person.active ? 'Actif' : 'Inactif'}</td><td>{person.clientsCreated}</td><td>{person.reservationsCreated}</td><td>{person.receiptsCount}</td><td><strong>{money(person.revenue, data.hotel.currency)}</strong></td><td>{person.closedCashSessions} clôturée(s) / {person.cashSessions}</td><td>{person.shiftReports}</td><td>{person.operations}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>Aucun compte Réceptionniste n’est disponible.</p>)}

        {tab === 'clients' && <ClientTable records={data.records as ClientRecord[]} timezone={data.hotel.timezone} />}
        {tab === 'reservations' && <ReservationTable records={data.records as ReservationRecord[]} currency={data.hotel.currency} cancellationBusy={cancellationBusy} cancel={cancelReservation} />}
        {tab === 'receipts' && <ReceiptTable records={data.records as ReceiptRecord[]} timezone={data.hotel.timezone} currency={data.hotel.currency} />}
        {tab === 'cash' && <CashTable records={data.records as CashRecord[]} timezone={data.hotel.timezone} currency={data.hotel.currency} />}
        {tab === 'reports' && <ReportTable records={data.records as ReportRecord[]} timezone={data.hotel.timezone} currency={data.hotel.currency} />}
        {tab === 'activity' && <ActivityTable records={data.records as ActivityRecord[]} timezone={data.hotel.timezone} />}

        {tab !== 'summary' && data.pagination.total > 0 && <div className={styles.pagination}><span>Page {data.pagination.page} sur {data.pagination.totalPages}</span><div><button type="button" disabled={busy || page <= 1} onClick={() => setPage((current) => current - 1)}>Précédent</button><button type="button" disabled={busy || page >= data.pagination.totalPages} onClick={() => setPage((current) => current + 1)}>Suivant</button></div></div>}
        <p className={styles.note}>Les recettes comprennent les paiements positifs de réception et les encaissements directs du restaurant, sans double comptage. Montants en XAF.</p>
      </section>
    </>}
  </div>;
}

function ClientTable({ records, timezone }: { records: ClientRecord[]; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucun client enregistré par cette équipe sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Client</th><th>Coordonnées</th><th>Identité / adresse</th><th>Enregistré par</th><th>Date</th><th>Séjours</th><th>Pièce jointe</th></tr></thead><tbody>{records.map((client) => <tr key={client.id}><td><strong>{client.name}</strong><small>{client.nationality ?? 'Nationalité non renseignée'}</small></td><td>{client.phone ?? '—'}<small>{client.email ?? 'E-mail non renseigné'}</small></td><td>{[client.idType, client.idNumber].filter(Boolean).join(' · ') || 'Pièce non renseignée'}<small>{client.address ?? 'Adresse non renseignée'}</small>{client.notes && <details><summary>Notes</summary><span>{client.notes}</span></details>}</td><td>{client.registeredBy}</td><td>{dateTime(client.createdAt, timezone)}</td><td>{client.reservationCount}</td><td>{client.idDocumentName ? <a href={`/api/reception/clients/${client.id}/document`} target="_blank" rel="noreferrer">Ouvrir le scan</a> : '—'}</td></tr>)}</tbody></table></div>;
}

function reservationStatusLabel(status: string) {
  const labels: Record<string, string> = {
    PENDING: 'En attente',
    CONFIRMED: 'Confirmée',
    CANCELLED: 'Annulée',
    CHECKED_IN: 'Client installé',
    CHECKED_OUT: 'Terminée',
  };
  return labels[status] ?? status;
}

function ReservationTable({ records, currency, cancellationBusy, cancel }: { records: ReservationRecord[]; currency: string; cancellationBusy: boolean; cancel: (reservation: ReservationRecord) => void }) {
  if (!records.length) return <p className={styles.empty}>Aucune réservation enregistrée par cette équipe sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Séjour</th><th>Client</th><th>Chambre</th><th>Arrivée – départ</th><th>Occupants</th><th>Tarif / nuit</th><th>Total</th><th>Réceptionniste</th><th>Actions</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td><strong>{item.reference}</strong><small>{reservationStatusLabel(item.status)}</small></td><td>{item.clientName}<small>{item.clientPhone ?? 'Téléphone non renseigné'}</small></td><td>{item.roomNumber ?? '—'}</td><td>{item.checkInDate} – {item.checkOutDate}</td><td>{item.adults} adulte(s), {item.children} enfant(s)</td><td>{money(item.nightlyRate, currency)}</td><td><strong>{money(item.totalAmount, currency)}</strong></td><td>{item.receptionist}</td><td>{['PENDING', 'CONFIRMED'].includes(item.status) && <button type="button" className={styles.dangerButton} disabled={cancellationBusy} onClick={() => cancel(item)}>Annuler</button>}</td></tr>)}</tbody></table></div>;
}

function ReceiptTable({ records, timezone, currency }: { records: ReceiptRecord[]; timezone: string; currency: string }) {
  if (!records.length) return <p className={styles.empty}>Aucun encaissement attribué à cette équipe sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Origine / référence</th><th>Client / chambre</th><th>Réceptionniste</th><th>Moyen</th><th>Montant</th></tr></thead><tbody>{records.map((item) => <tr key={`${item.type}-${item.id}`}><td>{dateTime(item.createdAt, timezone)}</td><td><strong>{item.type} · {item.reference}</strong><small>{item.description ?? '—'}</small></td><td>{item.clientName}<small>{item.roomNumber ? `Chambre ${item.roomNumber}` : '—'}</small></td><td>{item.receptionist}</td><td>{item.method}</td><td><strong>{money(item.amount, currency)}</strong></td></tr>)}</tbody></table></div>;
}

function CashTable({ records, timezone, currency }: { records: CashRecord[]; timezone: string; currency: string }) {
  if (!records.length) return <p className={styles.empty}>Aucune session de caisse sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Réceptionniste</th><th>Service</th><th>État</th><th>Ouverture</th><th>Clôture</th><th>Fond de caisse</th><th>Théorique</th><th>Compté</th><th>Écart</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{item.receptionist}</td><td>{item.shiftType === 'DAY' ? 'Jour' : item.shiftType === 'NIGHT' ? 'Nuit' : '—'}</td><td>{item.status === 'CLOSED' ? 'Clôturée' : 'Ouverte'}</td><td>{dateTime(item.openedAt, timezone)}</td><td>{dateTime(item.closedAt, timezone)}</td><td>{money(item.openingAmount, currency)}</td><td>{money(item.expectedCash, currency)}</td><td>{money(item.countedAmount, currency)}</td><td>{money(item.variance, currency)}</td></tr>)}</tbody></table></div>;
}

function ReportTable({ records, timezone, currency }: { records: ReportRecord[]; timezone: string; currency: string }) {
  if (!records.length) return <p className={styles.empty}>Aucun rapport de service sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date / service</th><th>Réceptionniste</th><th>Durée</th><th>Dépenses déclarées</th><th>Consignes / incidents</th><th>Synthèse</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{item.shiftDate}<small>{item.shiftType === 'DAY' ? 'Jour' : 'Nuit'}</small></td><td>{item.receptionist}</td><td>{dateTime(item.startedAt, timezone)} – {dateTime(item.endedAt, timezone)}</td><td>{item.expenseCount} · {money(item.expenseTotal, currency)}</td><td>{item.handoverNotes ?? item.incidentNotes ?? '—'}</td><td><details><summary>Afficher</summary><pre>{JSON.stringify(item.summary, null, 2)}</pre></details></td></tr>)}</tbody></table></div>;
}

function ActivityTable({ records, timezone }: { records: ActivityRecord[]; timezone: string }) {
  if (!records.length) return <p className={styles.empty}>Aucune opération de réception journalisée sur la période.</p>;
  return <div className={styles.tableWrap}><table><thead><tr><th>Date</th><th>Réceptionniste</th><th>Opération</th><th>Résultat</th><th>Élément concerné</th><th>Détails</th></tr></thead><tbody>{records.map((item) => <tr key={item.id}><td>{dateTime(item.createdAt, timezone)}</td><td>{item.actor}</td><td>{readableAction(item.action)}</td><td>{readableResult(item.result)}</td><td>{item.targetId ?? '—'}</td><td><details><summary>Afficher</summary><pre>{JSON.stringify(item.details, null, 2)}</pre></details></td></tr>)}</tbody></table></div>;
}
