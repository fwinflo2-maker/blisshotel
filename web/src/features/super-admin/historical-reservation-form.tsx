'use client';

import { DateInput } from '@/components/date-input';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Archive, BedDouble, CalendarDays, CheckCircle2, UserRound } from 'lucide-react';
import { DEFAULT_BREAKFAST_PRICE_XAF, receptionistBonusEntitlement, REFERRAL_COMMISSION_XAF } from '@/features/reception/domain';

type Options = {
  currency: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  receptionists: { id: string; name: string; active: boolean }[];
  rooms: { id: string; number: string; floor: string | null; active: boolean; capacity: number | null; category: string; status: string; housekeepingStatus: string; technicalStatus: string; hasOpenHousekeepingTask: boolean; unavailableReason: string | null; defaultNightlyRate: string; nightlyRateMin: string | null; nightlyRateMax: string | null; siestaRateMin: string | null; siestaRateMax: string | null; breakfastPriceInput: string | null }[];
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
  stayType: 'OVERNIGHT' | 'SIESTA';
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

function roomRateLabel(room: Options['rooms'][number], currency: string, stayType: ReservationForm['stayType']) {
  const minimum = stayType === 'SIESTA' ? room.siestaRateMin : room.nightlyRateMin;
  const maximum = stayType === 'SIESTA' ? room.siestaRateMax : room.nightlyRateMax;
  if (!minimum || !maximum) return stayType === 'SIESTA' ? 'tarif de sieste non configuré' : 'tarif non configuré';
  const unit = stayType === 'SIESTA' ? ' / sieste' : ' / nuit';
  return minimum === maximum
    ? `${formatCurrency(minimum, currency)}${unit}`
    : `${formatCurrency(minimum, currency)} – ${formatCurrency(maximum, currency)}${unit}`;
}

function newReservationForm(): ReservationForm {
  const checkout = new Date();
  checkout.setDate(checkout.getDate() - 1);
  const checkin = new Date(checkout);
  checkin.setDate(checkin.getDate() - 1);
  return {
    receptionistId: '',
    roomId: '',
    stayType: 'OVERNIGHT',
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

export default function HistoricalReservationForm({ selfService = false }: { selfService?: boolean }) {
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
          receptionistId: selfService ? data.receptionists[0]?.id ?? '' : current.receptionistId,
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
  }, [clientSearch, reloadKey, selfService]);

  const selectedRoom = options?.rooms.find((room) => room.id === form.roomId);
  const nights = useMemo(() => {
    if (form.stayType === 'SIESTA') return 0;
    if (!form.checkInDate || !form.checkOutDate) return 0;
    const checkIn = Date.parse(`${form.checkInDate}T00:00:00Z`);
    const checkOut = Date.parse(`${form.checkOutDate}T00:00:00Z`);
    return Number.isFinite(checkIn) && Number.isFinite(checkOut) ? Math.round((checkOut - checkIn) / 86_400_000) : 0;
  }, [form.checkInDate, form.checkOutDate, form.stayType]);
  const breakfastPrice = Number(selectedRoom?.breakfastPriceInput ?? DEFAULT_BREAKFAST_PRICE_XAF);
  const breakfastDays = form.includeBreakfast && form.stayType === 'OVERNIGHT' ? Math.min(Math.max(form.breakfastDays || 1, 1), Math.max(nights, 1)) : 0;
  const commission = Number(REFERRAL_COMMISSION_XAF);
  const bonus = form.stayType === 'OVERNIGHT' ? receptionistBonusEntitlement(form.nightlyRate, selectedRoom?.nightlyRateMax) : 0;
  const total = Number(form.nightlyRate) * (form.stayType === 'SIESTA' ? 1 : nights) + breakfastPrice * breakfastDays;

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
        ...(form.stayType === 'SIESTA' ? {
          checkOutDate: undefined,
          checkOutTime: undefined,
          includeBreakfast: false,
          includeCommission: false,
          includeReceptionistBonus: false,
        } : {}),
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
      if (selfService) nextForm.receptionistId = form.receptionistId;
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
        <div><p>{selfService ? 'RÉCEPTION' : 'SAISIE RÉTROACTIVE · ADMINISTRATION'}</p><h2>{selfService ? 'Enregistrer une réservation passée' : 'Enregistrer un séjour rétroactif'}</h2></div>
        <Archive size={19} />
      </div>
      <p>{selfService ? 'Pour un séjour déjà terminé. Cochez la case de règlement uniquement si vous recevez l’argent maintenant : le montant entre en espèces dans votre caisse ouverte. Ne la cochez pas si l’argent n’est pas entre vos mains, ou si vous l’avez déjà encaissé dans « Encaisser une réservation antérieure ».' : <>Cette saisie est attribuée au réceptionniste sélectionné comme si ce réceptionniste avait enregistré lui-même le séjour. Si le paiement est déclaré reçu, le séjour est enregistré comme terminé. Sinon, il reste en cours et apparaît dans la liste des clients à encaisser de la réception, qui pourra enregistrer le paiement puis clôturer le séjour.</>}</p>
      <div className="sa-history-warning"><CalendarDays size={16} /><span>Les dates saisies sont historiques et la saisie reste traçable dans le journal d’audit. Un séjour non réglé reste ouvert et sa chambre occupée jusqu’à son règlement et sa clôture par la réception.</span></div>
    </div>

    {error && <div className="sa-alert is-error" role="alert">{error}</div>}
    {success && <div className="sa-alert is-success" role="status"><CheckCircle2 size={16} /> Réservation {success.reference} enregistrée pour {success.clientName}, chambre {success.roomNumber}, attribuée à {success.receptionistName}.</div>}

    {!options && !error ? <div className="sa-loading" role="status">Chargement des réceptionnistes, chambres et clients…</div> : null}
    {!options && error && <button className="sa-button" onClick={() => { setError(''); setReloadKey((value) => value + 1); }}>Réessayer le chargement</button>}
    {options && <form className="sa-panel sa-history-form" onSubmit={(event) => void submit(event)}>
      <section>
        <div className="sa-history-section-title"><UserRound size={17} /><div><h3>Attribution et client</h3><p>Ces champs identifient le réceptionniste et le client du dossier.</p></div></div>
        <div className="sa-history-fields">
          {!selfService && <label><span>Réceptionniste responsable *</span><select required value={form.receptionistId} onChange={(event) => setForm({ ...form, receptionistId: event.target.value })}><option value="">Choisir un réceptionniste</option>{options.receptionists.map((user) => <option key={user.id} value={user.id}>{user.name}{user.active ? '' : ' · compte inactif'}</option>)}</select></label>}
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
          <label><span>Type de séjour *</span><select required value={form.stayType} onChange={(event) => { const stayType = event.target.value as ReservationForm['stayType']; const rate = stayType === 'SIESTA' ? selectedRoom?.siestaRateMin : selectedRoom?.nightlyRateMin; setForm({ ...form, stayType, nightlyRate: rate ?? '', rateReason: '', includeBreakfast: false, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '' }); }}><option value="OVERNIGHT">Nuitée(s)</option><option value="SIESTA">Sieste · durée fixe de 3 h 30</option></select></label>
          <label className="sa-history-wide"><span>Chambre *</span><select required value={form.roomId} onChange={(event) => { const room = options.rooms.find((item) => item.id === event.target.value); const rate = form.stayType === 'SIESTA' ? room?.siestaRateMin : room?.nightlyRateMin; setForm({ ...form, roomId: event.target.value, nightlyRate: rate ?? (form.stayType === 'OVERNIGHT' && room && Number(room.defaultNightlyRate) > 0 ? room.defaultNightlyRate : ''), rateReason: '', includeBreakfast: false, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '', breakfastName: 'Petit-déjeuner' }); }}><option value="">Choisir une chambre</option>{options.rooms.map((room) => <option key={room.id} value={room.id} disabled={room.status === 'OUT_OF_SERVICE' || room.technicalStatus !== 'OPERATIONAL' || room.hasOpenHousekeepingTask || !room.active}>{room.number} · {room.category}{room.floor ? ` · étage ${room.floor}` : ''} · {roomRateLabel(room, options.currency, form.stayType)} · {roomStatusLabel(room)}{room.unavailableReason ? ` · ${room.unavailableReason}` : ''}</option>)}</select></label>
          <label><span>Date d’arrivée *</span><DateInput required value={form.checkInDate} onChange={(event) => setForm({ ...form, checkInDate: event.target.value })} /></label>
          <label><span>Heure d’arrivée *</span><input type="time" required value={form.checkInTime} onChange={(event) => setForm({ ...form, checkInTime: event.target.value })} /></label>
          {form.stayType === 'OVERNIGHT' ? <>
            <label><span>Date de départ *</span><DateInput required value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} /></label>
            <label><span>Heure de départ *</span><input type="time" required value={form.checkOutTime} onChange={(event) => setForm({ ...form, checkOutTime: event.target.value })} /></label>
          </> : <p className="sa-help sa-history-wide">Durée de sieste fixe de 3 h 30. L’heure de départ est calculée automatiquement à partir de l’arrivée.</p>}
          <label><span>Adultes *</span><input type="number" min="1" max="100" required value={form.adults} onChange={(event) => setForm({ ...form, adults: event.target.value })} /></label>
          <label><span>Enfants</span><input type="number" min="0" max="100" value={form.children} onChange={(event) => setForm({ ...form, children: event.target.value })} /></label>
          <label><span>{form.stayType === 'SIESTA' ? `Prix forfaitaire sieste (${options.currency}) *` : `Tarif par nuit (${options.currency}) *`}</span><input type="number" min="0.01" max="99999999.99" step="0.01" required value={form.nightlyRate} onChange={(event) => setForm({ ...form, nightlyRate: event.target.value, rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} /></label>
          {form.stayType === 'OVERNIGHT' && <label className="sa-history-wide"><span>Justification du tarif (obligatoire hors fourchette)</span><input maxLength={500} value={form.rateReason} onChange={(event) => setForm({ ...form, rateReason: event.target.value })} placeholder="Motif du tarif convenu, si nécessaire" /></label>}
        </div>
        {selectedRoom && <div>
          <p className="sa-help">{form.stayType === 'SIESTA' ? `Tarif de sieste : ${roomRateLabel(selectedRoom, options.currency, form.stayType)}` : `${Number(selectedRoom.defaultNightlyRate) > 0 ? `Tarif de référence : ${formatCurrency(selectedRoom.defaultNightlyRate, options.currency)}` : 'Tarif de référence non configuré'}${selectedRoom.nightlyRateMin && selectedRoom.nightlyRateMax ? ` · Fourchette : ${selectedRoom.nightlyRateMin}–${selectedRoom.nightlyRateMax} ${options.currency}` : ''}`} · Capacité : {selectedRoom.capacity ?? 'illimitée'} personne(s) · État : {roomStatusLabel(selectedRoom)}</p>
          {form.stayType === 'OVERNIGHT' && <label className="sa-history-confirm"><input type="checkbox" checked={form.includeBreakfast} onChange={(event) => setForm({ ...form, includeBreakfast: event.target.checked, breakfastDays: event.target.checked ? Math.max(nights, 1) : form.breakfastDays })} /><span>Associer le petit-déjeuner à la chambre (+{formatCurrency(selectedRoom.breakfastPriceInput ?? DEFAULT_BREAKFAST_PRICE_XAF, options.currency)}/jour)</span></label>}
          {form.includeBreakfast && form.stayType === 'OVERNIGHT' && <div className="sa-history-fields">
            <label><span>Nombre de jours de petit-déjeuner</span><select value={breakfastDays || 1} onChange={(event) => setForm({ ...form, breakfastDays: Number(event.target.value) })}>{Array.from({ length: Math.max(nights, 1) }, (_, index) => index + 1).map((day) => <option value={day} key={day}>{day} jour{day > 1 ? 's' : ''} · {formatCurrency(String(breakfastPrice * day), options.currency)}</option>)}</select></label>
            <label><span>Nom du petit-déjeuner *</span><input required minLength={2} maxLength={160} value={form.breakfastName} onChange={(event) => setForm({ ...form, breakfastName: event.target.value })} /></label>
          </div>}
          <label className="sa-history-confirm"><input type="checkbox" checked={form.paymentReceived} onChange={(event) => setForm({ ...form, paymentReceived: event.target.checked })} /><span>{selfService ? 'Je reçois l’argent maintenant — l’ajouter à ma caisse' : 'Le client a déjà réglé le séjour — enregistrer l’encaissement sur le folio'} ({form.paymentReceived ? 'soldé' : 'sinon le séjour reste ouvert et le solde sera encaissé par la réception'})</span></label>
          {!selfService && form.stayType === 'OVERNIGHT' && <label className="sa-history-confirm"><input type="checkbox" checked={form.includeCommission} onChange={(event) => setForm({ ...form, includeCommission: event.target.checked })} /><span>Verser la commission de cette réservation depuis la caisse ({formatCurrency(String(commission), options.currency)})</span></label>}
          {form.includeCommission && form.stayType === 'OVERNIGHT' && <div className="sa-history-fields">
            <label><span>Nom du bénéficiaire *</span><input required minLength={2} maxLength={70} value={form.commissionRecipientName} onChange={(event) => setForm({ ...form, commissionRecipientName: event.target.value })} /></label>
            <label><span>Téléphone du bénéficiaire *</span><input required type="tel" minLength={6} maxLength={25} value={form.commissionRecipientPhone} onChange={(event) => setForm({ ...form, commissionRecipientPhone: event.target.value })} /></label>
          </div>}
          {!selfService && form.stayType === 'OVERNIGHT' && bonus > 0 && <label className="sa-history-confirm"><input type="checkbox" checked={form.includeReceptionistBonus} onChange={(event) => setForm({ ...form, includeReceptionistBonus: event.target.checked, receptionistBonusReason: event.target.checked ? '' : form.receptionistBonusReason })} /><span>Enregistrer le bonus logement du réceptionniste comme montant à lui verser ({formatCurrency(String(bonus), options.currency)}) — le versement et la déduction de caisse se feront plus tard par la direction</span></label>}
          {!selfService && form.stayType === 'OVERNIGHT' && !form.includeReceptionistBonus && <label className="sa-history-wide"><span>Motif de la dérogation au bonus {bonus > 0 ? '*' : '(si applicable)'}</span><input required={bonus > 0} maxLength={500} value={form.receptionistBonusReason} onChange={(event) => setForm({ ...form, receptionistBonusReason: event.target.value })} placeholder="Ex. bonus non accordé pour ce séjour" /></label>}
          {!selfService && form.stayType === 'OVERNIGHT' && <p className="sa-help">Commission apporteur : forfait de 5 000 FCFA par réservation lorsque la case de versement est cochée. Bonus logement réceptionniste : uniquement lorsque le tarif saisi dépasse la fourchette autorisée de la chambre — 0 jusqu’à 20 000, 1 000 de 20 000,01 à 25 000, 1 500 de 25 000,01 à 30 000, 2 000 de 30 000,01 à 35 000, et 3 000 au-delà de 35 000 FCFA. Montant calculé : {formatCurrency(String(bonus), options.currency)}.</p>}
        </div>}
        <div className="sa-history-summary">
          <span>{form.stayType === 'SIESTA' ? '1 sieste · 3 h 30' : nights > 0 ? `${nights} nuit${nights > 1 ? 's' : ''}` : 'Vérifiez les dates'}</span>
          <strong>{Number.isFinite(total) && total > 0 ? new Intl.NumberFormat('fr-FR', { style: 'currency', currency: options.currency, maximumFractionDigits: 2 }).format(total) : '—'}</strong>
          <small>Total estimé du séjour · {form.paymentReceived ? 'Paiement déclaré reçu' : 'Paiement non déclaré — solde à encaisser'}</small>
        </div>
        {selectedRoom?.capacity && <p className="sa-help">Capacité maximale de la chambre : {selectedRoom.capacity} personne(s).</p>}
      </section>

      <label className="sa-history-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Je confirme que ces données correspondent à un séjour réellement effectué{selfService ? '.' : '. La saisie et l’encaissement sont enregistrés à mon nom, hors de la caisse du réceptionniste.'}</span></label>
      <div className="sa-history-actions"><button className="sa-button primary" disabled={busy || options.receptionists.length === 0 || options.rooms.length === 0}>{busy ? 'Enregistrement…' : 'Enregistrer la réservation historique'}</button></div>
      {options.receptionists.length === 0 && <p className="sa-help">Aucun compte avec le rôle Réceptionniste n’est disponible. Créez ou réactivez un compte avant la saisie.</p>}
    </form>}
  </div>;
}
