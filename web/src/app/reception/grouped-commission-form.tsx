'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { REFERRAL_COMMISSION_XAF } from '@/features/reception/domain';
import { formatFrenchDate } from '@/components/date-input-format';

export type GroupedCommissionInput = { recipientName: string; recipientPhone: string; items: { reservationId: string; amount: string }[] };

type Reservation = { id: string; reference: string; client: string; room: string | null; checkInDate: string; checkOutDate: string };

/** Commission d'un apporteur qui a amené plusieurs clients, à montant négocié. */
export default function GroupedCommissionForm({ currency, submit }: {
  currency: string;
  submit: (input: GroupedCommissionInput) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [sending, setSending] = useState(false);
  const defaultAmount = currency === 'XAF' ? String(Number(REFERRAL_COMMISSION_XAF)) : '';

  const load = useCallback(() => {
    fetch('/api/reception/commissions', { cache: 'no-store' })
      .then(async (response) => { if (!response.ok) throw new Error(); setReservations((await response.json()).reservations); setLoadError(false); })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  const items = Object.entries(selected).map(([reservationId, amount]) => ({ reservationId, amount }));
  const total = items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const needle = search.trim().toLocaleLowerCase('fr');
  const visible = reservations.filter((reservation) => reservation.id in selected
    || `${reservation.client} ${reservation.reference} ${reservation.room ?? ''}`.toLocaleLowerCase('fr').includes(needle));

  function toggle(id: string) {
    setSelected((current) => {
      const { [id]: existing, ...rest } = current;
      return existing === undefined ? { ...current, [id]: defaultAmount } : rest;
    });
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!items.length) return;
    setSending(true);
    const saved = await submit({ recipientName: name, recipientPhone: phone, items });
    setSending(false);
    if (saved) { setName(''); setPhone(''); setSearch(''); setSelected({}); }
    load();
  }

  return <details className="reception-prior-payment reception-grouped-commission" onToggle={(event) => { if (event.currentTarget.open) load(); }}>
    <summary><span><strong>Commission groupée</strong><small>Une même personne a amené plusieurs clients : cochez les réservations et saisissez le montant négocié pour chacune.</small></span></summary>
    <form className="reception-operation-form" onSubmit={(event) => void send(event)}>
      <label><span>Nom de l’apporteur</span><input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={70} required /></label>
      <label><span>Téléphone de l’apporteur</span><input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} minLength={6} maxLength={25} required /></label>
      <label><span>Rechercher une réservation</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Client, référence ou chambre" /></label>
      <ul className="reception-commission-list">
        {visible.map((reservation) => <li key={reservation.id}>
          <label>
            <input type="checkbox" checked={reservation.id in selected} onChange={() => toggle(reservation.id)} />
            <span><strong>{reservation.client}</strong><small>Chambre {reservation.room} · {formatFrenchDate(reservation.checkInDate)} → {formatFrenchDate(reservation.checkOutDate)} · {reservation.reference}</small></span>
          </label>
          {reservation.id in selected && <input type="number" aria-label={`Commission pour ${reservation.client} (${currency})`} placeholder={`Montant (${currency})`} min="0.01" step="0.01" max="99999999.99" value={selected[reservation.id]} onChange={(event) => setSelected((current) => ({ ...current, [reservation.id]: event.target.value }))} required />}
        </li>)}
        {!visible.length && <li>{loadError ? 'Impossible de charger les réservations. Refermez puis rouvrez cette section.' : 'Aucune réservation sans commission.'}</li>}
      </ul>
      <p className="reception-note">{items.length} réservation(s) · total {total.toLocaleString('fr-FR')} {currency === 'XAF' ? 'FCFA' : currency}, sorti de votre caisse en espèces.</p>
      <button className="reception-button primary" disabled={sending || !items.length}>Verser la commission</button>
    </form>
  </details>;
}
