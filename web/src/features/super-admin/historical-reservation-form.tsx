'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Archive, BedDouble, CalendarDays, CheckCircle2, UserRound } from 'lucide-react';
import { receptionistBonusEntitlement } from '@/features/reception/domain';

type Options = {
  currency: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  receptionists: { id: string; name: string; active: boolean }[];
  rooms: { id: string; number: string; floor: string | null; active: boolean; capacity: number | null; category: string; status: string; housekeepingStatus: string; technicalStatus: string; hasOpenHousekeepingTask: boolean; unavailableReason: string | null; defaultNightlyRate: string; nightlyRateMin: string | null; nightlyRateMax: string | null; breakfastPriceInput: string | null }[];
  clients: { id: string; name: string; phone: string | null; email: string | null }[];
};

type ClientForm = {
  name: string;
  phone: string;
  email: string;
  nationality: string;
  address: string;
  idType: string;
  idNumber: string;
};

type ReservationForm = {
  receptionistId: string;
  roomId: string;
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  checkOutTime: string;
  adults: string;
  children: string;
  nightlyRate: string;
  rateReason: string;
  includeBreakfast: boolean;
  breakfastDays: number;
  paymentReceived: boolean;
  includeCommission: boolean;
  includeReceptionistBonus: boolean;
  receptionistBonusReason: string;
  commissionRecipientName: string;
  commissionRecipientPhone: string;
  breakfastName: string;
};

function inputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatCurrency(value: string, currency: string) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value));
}

function roomStatusLabel(room: Options['rooms'][number]) {
  if (!room.active) return 'désactivée';
  if (room.status === 'OUT_OF_SERVICE' || room.technicalStatus !== 'OPERATIONAL') return 'indisponible';
  if (room.hasOpenHousekeepingTask) return 'préparation / entretien';
  if (room.status === 'OCCUPIED') return 'occupée';
  if (room.status === 'DIRTY' || room.housekeepingStatus === 'DIRTY' || room.housekeepingStatus === 'TO_CLEAN') return 'à nettoyer';
  return 'disponible';
}

function roomRateLabel(room: Options['rooms'][number], currency: string) {
  if (!room.nightlyRateMin || !room.nightlyRateMax) return 'tarif non configuré';
  return room.nightlyRateMin === room.nightlyRateMax
    ? `${formatCurrency(room.nightlyRateMin, currency)} / nuit`
    : `${formatCurrency(room.nightlyRateMin, currency)} – ${formatCurrency(room.nightlyRateMax, currency)} / nuit`;
}

function newReservationForm(): ReservationForm {
  const checkout = new Date();
  checkout.setDate(checkout.getDate() - 1);
  const checkin = new Date(checkout);
  checkin.setDate(checkin.getDate() - 1);
  return {
    receptionistId: '',
    roomId: '',
    checkInDate: inputDate(checkin),
    checkInTime: '14:00',
    checkOutDate: inputDate(checkout),
    checkOutTime: '12:00',
    adults: '1',
    children: '0',
    nightlyRate: '',
    rateReason: '',
    includeBreakfast: false,
    breakfastDays: 1,
    paymentReceived: false,
    includeCommission: false,
    includeReceptionistBonus: false,
    receptionistBonusReason: '',
    commissionRecipientName: '',
    commissionRecipientPhone: '',
    breakfastName: 'Petit-déjeuner',
  };
}

const emptyClient: ClientForm = {
  name: '',
  phone: '',
  email: '',
  nationality: '',
  address: '',
  idType: '',
  idNumber: '',
};

async function loadOptions(query = '') {
  const response = await fetch(`/api/super-admin/historical-reservations?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
  const data = await response.json().catch(() => null) as (Options & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.error ?? 'Impossible de charger les données de réservation.');
  return data;
}

export default function HistoricalReservationForm() {
  const [options, setOptions] = useState<Options | null>(null);
  const [form, setForm] = useState<ReservationForm>(newReservationForm);
  const [clientMode, setClientMode] = useState<'existing' | 'new'>('existing');
  const [clientId, setClientId] = useState('');
  const [clientSearch, setClientSearch] = useState('');
  const [clientForm, setClientForm] = useState<ClientForm>(emptyClient);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<{ reference: string; receptionistName: string; clientName: string; roomNumber: string } | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void loadOptions(clientSearch).then((data) => {
        if (!active) return;
        setOptions(data);
        setForm((current) => ({
          ...current,
          checkInTime: current.checkInTime === '14:00' && data.checkInTime ? data.checkInTime : current.checkInTime,
          checkOutTime: current.checkOutTime === '12:00' && data.checkOutTime ? data.checkOutTime : current.checkOutTime,
        }));
      }).catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Impossible de charger les données de réservation.');
      });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [clientSearch, reloadKey]);

  const selectedRoom = options?.rooms.find((room) => room.id === form.roomId);
  const nights = useMemo(() => {
    if (!form.checkInDate || !form.checkOutDate) return 0;
    const checkIn = Date.parse(`${form.checkInDate}T00:00:00Z`);
    const checkOut = Date.parse(`${form.checkOutDate}T00:00:00Z`);
    return Number.isFinite(checkIn) && Number.isFinite(checkOut) ? Math.round((checkOut - checkIn) / 86_400_000) : 0;
  }, [form.checkInDate, form.checkOutDate]);
  const breakfastPrice = selectedRoom?.breakfastPriceInput ? Number(selectedRoom.breakfastPriceInput) : 0;
  const breakfastDays = form.includeBreakfast ? Math.min(Math.max(form.breakfastDays || 1, 1), Math.max(nights, 1)) : 0;
  const commission = form.includeCommission
    ? Number(form.nightlyRate) <= 20_000
      ? 0
      : Number(form.nightlyRate) < 25_000
        ? 2_500
        : 5_000
    : 0;
  const bonus = receptionistBonusEntitlement(form.nightlyRate, selectedRoom?.nightlyRateMax);
  const total = Number(form.nightlyRate) * nights + breakfastPrice * breakfastDays;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess(null);
    if (!confirmed) {
      setError('Confirmez que les informations correspondent à un séjour réellement terminé.');
      return;
    }
    if (clientMode === 'existing' && !clientId) {
      setError('Sélectionnez un client existant ou choisissez de créer une nouvelle fiche.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        ...form,
        breakfastDays: form.includeBreakfast ? breakfastDays : undefined,
        commissionRecipientName: form.includeCommission ? form.commissionRecipientName : undefined,
        commissionRecipientPhone: form.includeCommission ? form.commissionRecipientPhone : undefined,
        adults: Number(form.adults),
        children: Number(form.children),
        ...(clientMode === 'existing'
          ? { clientId }
          : { client: clientForm }),
        idempotencyKey: crypto.randomUUID(),
      };
      const response = await fetch('/api/super-admin/historical-reservations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => null) as ({ error?: string; reservation?: typeof success } | null);
      if (!response.ok || !data?.reservation) throw new Error(data?.error ?? 'La réservation historique n’a pas pu être créée.');
      setSuccess(data.reservation);
      const nextForm = newReservationForm();
      nextForm.checkInTime = options?.checkInTime ?? nextForm.checkInTime;
      nextForm.checkOutTime = options?.checkOutTime ?? nextForm.checkOutTime;
      setForm(nextForm);
      setClientId('');
      setClientSearch('');
      setClientForm(emptyClient);
      setClientMode('existing');
      setConfirmed(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'La réservation historique n’a pas pu être créée.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="sa-history-layout">
    <div className="sa-panel sa-history-intro">
      <div className="sa-panel-heading">
        <div><p>SAISIE RÉTROACTIVE · ADMINISTRATION</p><h2>Saisir un séjour déjà terminé</h2></div>
        <Archive size={19} />
      </div>
      <p>Cette saisie est attribuée au réceptionniste sélectionné comme si ce réceptionniste avait enregistré lui-même le séjour. L’hébergement, le solde du folio, l’activité du séjour, la commission éventuelle et le bonus apparaissent dans son historique et dans les tableaux de bord concernés, comme une opération normale de réception.</p>
      <div className="sa-history-warning"><CalendarDays size={16} /><span>Les dates saisies sont historiques. Le séjour sera enregistré comme terminé et sa date de saisie restera traçable dans le journal d’audit.</span></div>
    </div>

    {error && <div className="sa-alert is-error" role="alert">{error}</div>}
    {success && <div className="sa-alert is-success" role="status"><CheckCircle2 size={16} /> Réservation {success.reference} enregistrée pour {success.clientName}, chambre {success.roomNumber}, attribuée à {success.receptionistName}.</div>}

    {!options && !error ? <div className="sa-loading" role="status">Chargement des réceptionnistes, chambres et clients…</div> : null}
    {!options && error && <button className="sa-button" onClick={() => { setError(''); setReloadKey((value) => value + 1); }}>Réessayer le chargement</button>}
    {options && <form className="sa-panel sa-history-form" onSubmit={(event) => void submit(event)}>
      <section>
        <div className="sa-history-section-title"><UserRound size={17} /><div><h3>Attribution et client</h3><p>Ces champs identifient le réceptionniste et le client du dossier.</p></div></div>
        <div className="sa-history-fields">
          <label><span>Réceptionniste responsable *</span><select required value={form.receptionistId} onChange={(event) => setForm({ ...form, receptionistId: event.target.value })}><option value="">Choisir un réceptionniste</option>{options.receptionists.map((user) => <option key={user.id} value={user.id}>{user.name}{user.active ? '' : ' · compte inactif'}</option>)}</select></label>
          <fieldset className="sa-history-client-mode"><legend>Fiche client</legend><label><input type="radio" checked={clientMode === 'existing'} onChange={() => { setClientMode('existing'); setClientForm(emptyClient); }} /> Client existant</label><label><input type="radio" checked={clientMode === 'new'} onChange={() => { setClientMode('new'); setClientId(''); }} /> Nouveau client</label></fieldset>
          {clientMode === 'existing' ? <>
            <label className="sa-history-wide"><span>Rechercher un client</span><input value={clientSearch} onChange={(event) => { setClientSearch(event.target.value); setClientId(''); }} placeholder="Nom, téléphone ou e-mail" /></label>
            <label className="sa-history-wide"><span>Client *</span><select required value={clientId} onChange={(event) => setClientId(event.target.value)}><option value="">{options.clients.length ? 'Sélectionner un client' : 'Aucun client trouvé'}</option>{options.clients.map((client) => <option key={client.id} value={client.id}>{client.name}{client.phone ? ` · ${client.phone}` : ''}{client.email ? ` · ${client.email}` : ''}</option>)}</select></label>
          </> : <>
            <label><span>Nom complet *</span><input required minLength={2} maxLength={160} value={clientForm.name} onChange={(event) => setClientForm({ ...clientForm, name: event.target.value })} /></label>
            <label><span>Téléphone</span><input maxLength={40} value={clientForm.phone} onChange={(event) => setClientForm({ ...clientForm, phone: event.target.value })} /></label>
            <label><span>E-mail</span><input type="email" maxLength={191} value={clientForm.email} onChange={(event) => setClientForm({ ...clientForm, email: event.target.value })} /></label>
            <label><span>Nationalité</span><input maxLength={80} value={clientForm.nationality} onChange={(event) => setClientForm({ ...clientForm, nationality: event.target.value })} /></label>
            <label><span>Adresse</span><input maxLength={255} value={clientForm.address} onChange={(event) => setClientForm({ ...clientForm, address: event.target.value })} /></label>
            <label><span>Type de pièce</span><input maxLength={40} value={clientForm.idType} onChange={(event) => setClientForm({ ...clientForm, idType: event.target.value })} /></label>
            <label><span>Numéro de pièce</span><input maxLength={80} value={clientForm.idNumber} onChange={(event) => setClientForm({ ...clientForm, idNumber: event.target.value })} /></label>
          </>}
        </div>
      </section>

      <section>
        <div className="sa-history-section-title"><BedDouble size={17} /><div><h3>Détails du séjour</h3><p>Indiquez les dates et heures réellement constatées à l’hôtel.</p></div></div>
        <div className="sa-history-fields">
          <label className="sa-history-wide"><span>Chambre *</span><select required value={form.roomId} onChange={(event) => { const room = options.rooms.find((item) => item.id === event.target.value); setForm({ ...form, roomId: event.target.value, nightlyRate: form.nightlyRate || (room && Number(room.defaultNightlyRate) > 0 ? room.defaultNightlyRate : ''), rateReason: '', includeBreakfast: false, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '', breakfastName: 'Petit-déjeuner' }); }}><option value="">Choisir une chambre</option>{options.rooms.map((room) => <option key={room.id} value={room.id} disabled={room.status === 'OUT_OF_SERVICE' || room.technicalStatus !== 'OPERATIONAL' || room.hasOpenHousekeepingTask || !room.active}>{room.number} · {room.category}{room.floor ? ` · étage ${room.floor}` : ''} · {roomRateLabel(room, options.currency)} · {roomStatusLabel(room)}{room.unavailableReason ? ` · ${room.unavailableReason}` : ''}</option>)}</select></label>
          <label><span>Date d’arrivée *</span><input type="date" required value={form.checkInDate} onChange={(event) => setForm({ ...form, checkInDate: event.target.value })} /></label>
          <label><span>Heure d’arrivée *</span><input type="time" required value={form.checkInTime} onChange={(event) => setForm({ ...form, checkInTime: event.target.value })} /></label>
          <label><span>Date de départ *</span><input type="date" required value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} /></label>
          <label><span>Heure de départ *</span><input type="time" required value={form.checkOutTime} onChange={(event) => setForm({ ...form, checkOutTime: event.target.value })} /></label>
          <label><span>Adultes *</span><input type="number" min="1" max="100" required value={form.adults} onChange={(event) => setForm({ ...form, adults: event.target.value })} /></label>
          <label><span>Enfants</span><input type="number" min="0" max="100" value={form.children} onChange={(event) => setForm({ ...form, children: event.target.value })} /></label>
          <label><span>Tarif par nuit ({options.currency}) *</span><input type="number" min="0.01" max="99999999.99" step="0.01" required value={form.nightlyRate} onChange={(event) => setForm({ ...form, nightlyRate: event.target.value, rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} /></label>
          <label className="sa-history-wide"><span>Justification du tarif (obligatoire hors fourchette)</span><input maxLength={500} value={form.rateReason} onChange={(event) => setForm({ ...form, rateReason: event.target.value })} placeholder="Motif du tarif convenu, si nécessaire" /></label>
        </div>
        {selectedRoom && <div>
          <p className="sa-help">{Number(selectedRoom.defaultNightlyRate) > 0 ? `Tarif de référence : ${formatCurrency(selectedRoom.defaultNightlyRate, options.currency)}` : 'Tarif de référence non configuré'}{selectedRoom.nightlyRateMin && selectedRoom.nightlyRateMax ? ` · Fourchette : ${selectedRoom.nightlyRateMin}–${selectedRoom.nightlyRateMax} ${options.currency}` : ''} · Capacité : {selectedRoom.capacity ?? 'illimitée'} personne(s) · État : {roomStatusLabel(selectedRoom)}</p>
          {selectedRoom.breakfastPriceInput ? <label className="sa-history-confirm"><input type="checkbox" checked={form.includeBreakfast} onChange={(event) => setForm({ ...form, includeBreakfast: event.target.checked, breakfastDays: event.target.checked ? Math.max(nights, 1) : form.breakfastDays })} /><span>Associer le petit-déjeuner à la chambre (+{formatCurrency(selectedRoom.breakfastPriceInput, options.currency)}/jour)</span></label> : <p className="sa-help">Le petit-déjeuner doit être configuré dans la carte du restaurant.</p>}
          {form.includeBreakfast && <div className="sa-history-fields">
            <label><span>Nombre de jours de petit-déjeuner</span><select value={breakfastDays || 1} onChange={(event) => setForm({ ...form, breakfastDays: Number(event.target.value) })}>{Array.from({ length: Math.max(nights, 1) }, (_, index) => index + 1).map((day) => <option value={day} key={day}>{day} jour{day > 1 ? 's' : ''} · {formatCurrency(String(breakfastPrice * day), options.currency)}</option>)}</select></label>
            <label><span>Nom du petit-déjeuner *</span><input required minLength={2} maxLength={160} value={form.breakfastName} onChange={(event) => setForm({ ...form, breakfastName: event.target.value })} /></label>
          </div>}
          <label className="sa-history-confirm"><input type="checkbox" checked={form.paymentReceived} onChange={(event) => setForm({ ...form, paymentReceived: event.target.checked })} /><span>Le client a déjà réglé le séjour — enregistrer l’encaissement sur le folio ({form.paymentReceived ? 'soldé' : 'sinon le solde reste à encaisser par la réception'})</span></label>
          <label className="sa-history-confirm"><input type="checkbox" checked={form.includeCommission} onChange={(event) => setForm({ ...form, includeCommission: event.target.checked })} /><span>Verser la commission de cette réservation depuis la caisse ({formatCurrency(String(commission), options.currency)})</span></label>
          {form.includeCommission && <div className="sa-history-fields">
            <label><span>Nom du bénéficiaire *</span><input required minLength={2} maxLength={70} value={form.commissionRecipientName} onChange={(event) => setForm({ ...form, commissionRecipientName: event.target.value })} /></label>
            <label><span>Téléphone du bénéficiaire *</span><input required type="tel" minLength={6} maxLength={25} value={form.commissionRecipientPhone} onChange={(event) => setForm({ ...form, commissionRecipientPhone: event.target.value })} /></label>
          </div>}
          {bonus > 0 && <label className="sa-history-confirm"><input type="checkbox" checked={form.includeReceptionistBonus} onChange={(event) => setForm({ ...form, includeReceptionistBonus: event.target.checked, receptionistBonusReason: event.target.checked ? '' : form.receptionistBonusReason })} /><span>Enregistrer le bonus logement du réceptionniste comme montant à lui verser ({formatCurrency(String(bonus), options.currency)}) — le versement et la déduction de caisse se feront plus tard par la direction</span></label>}
          {!form.includeReceptionistBonus && <label className="sa-history-wide"><span>Motif de la dérogation au bonus {bonus > 0 ? '*' : '(si applicable)'}</span><input required={bonus > 0} maxLength={500} value={form.receptionistBonusReason} onChange={(event) => setForm({ ...form, receptionistBonusReason: event.target.value })} placeholder="Ex. bonus non accordé pour ce séjour" /></label>}
          <p className="sa-help">Commission apporteur : 0 FCFA jusqu’à 20 000, 2 500 FCFA au-dessus de 20 000 et sous 25 000, puis 5 000 FCFA dès 25 000. Bonus logement réceptionniste : uniquement lorsque le tarif saisi dépasse la fourchette autorisée de la chambre — 0 jusqu’à 20 000, 1 000 de 20 000,01 à 25 000, 1 500 de 25 000,01 à 30 000, 2 000 de 30 000,01 à 35 000, et 3 000 au-delà de 35 000 FCFA. Montant calculé : {formatCurrency(String(bonus), options.currency)}.</p>
        </div>}
        <div className="sa-history-summary">
          <span>{nights > 0 ? `${nights} nuit${nights > 1 ? 's' : ''}` : 'Vérifiez les dates'}</span>
          <strong>{Number.isFinite(total) && total > 0 ? new Intl.NumberFormat('fr-FR', { style: 'currency', currency: options.currency, maximumFractionDigits: 2 }).format(total) : '—'}</strong>
          <small>Total estimé du séjour · {form.paymentReceived ? 'Paiement déclaré reçu' : 'Paiement non déclaré — solde à encaisser'}</small>
        </div>
        {selectedRoom?.capacity && <p className="sa-help">Capacité maximale de la chambre : {selectedRoom.capacity} personne(s).</p>}
      </section>

      <label className="sa-history-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Je confirme que ces données correspondent à un séjour réellement terminé et que le réceptionniste sélectionné est celui à qui l’activité doit être attribuée.</span></label>
      <div className="sa-history-actions"><button className="sa-button primary" disabled={busy || options.receptionists.length === 0 || options.rooms.length === 0}>{busy ? 'Enregistrement…' : 'Enregistrer la réservation historique'}</button></div>
      {options.receptionists.length === 0 && <p className="sa-help">Aucun compte avec le rôle Réceptionniste n’est disponible. Créez ou réactivez un compte avant la saisie.</p>}
    </form>}
  </div>;
}
