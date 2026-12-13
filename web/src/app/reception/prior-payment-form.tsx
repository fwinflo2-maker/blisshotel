'use client';

import { useEffect, useState, type FormEvent } from 'react';

export type PriorPaymentInput = { clientName: string; clientPhone: string; roomId: string; details: string; amount: string; paymentMethodId: string; reference: string; idempotencyKey: string };

const empty = { clientName: '', clientPhone: '', roomId: '', details: '', amount: '', paymentMethodId: '', reference: '' };

/** Saisie, dans « Ma caisse », de l'argent d'une réservation faite avant le logiciel. */
export default function PriorPaymentForm({ methods, currency, submit }: {
  methods: { id: string; code: string; name: string }[];
  currency: string;
  submit: (input: PriorPaymentInput) => Promise<boolean>;
}) {
  const [form, setForm] = useState(empty);
  // La même clé est renvoyée tant que l'envoi n'a pas réussi : pas de double encaissement.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const [rooms, setRooms] = useState<{ id: string; number: string }[]>([]);
  const [roomsError, setRoomsError] = useState(false);
  useEffect(() => {
    fetch('/api/reception/prior-payments', { cache: 'no-store' })
      .then(async (response) => { if (!response.ok) throw new Error(); setRooms((await response.json()).rooms); })
      .catch(() => setRoomsError(true));
  }, []);
  const paymentMethodId = form.paymentMethodId || methods.find((method) => method.code === 'CASH')?.id || methods[0]?.id || '';
  const change = (patch: Partial<typeof empty>) => { setForm({ ...form, ...patch }); setKey(crypto.randomUUID()); };

  async function send(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    const saved = await submit({ ...form, paymentMethodId, idempotencyKey: key });
    setSending(false);
    if (saved) { setForm(empty); setKey(crypto.randomUUID()); }
  }

  return <details className="reception-prior-payment" open>
    <summary><span><strong>Encaisser une réservation antérieure</strong><small>Argent reçu aujourd’hui sur une réservation faite avant la mise en service du logiciel.</small></span></summary>
    <form className="reception-operation-form" onSubmit={(event) => void send(event)}>
      <label><span>Nom du client</span><input value={form.clientName} onChange={(event) => change({ clientName: event.target.value })} minLength={2} maxLength={160} required /></label>
      <label><span>Téléphone (facultatif)</span><input type="tel" value={form.clientPhone} onChange={(event) => change({ clientPhone: event.target.value })} maxLength={40} /></label>
      <label><span>Chambre</span><select value={form.roomId} onChange={(event) => change({ roomId: event.target.value })} required><option value="">Choisir la chambre</option>{rooms.map((room) => <option key={room.id} value={room.id}>Chambre {room.number}</option>)}</select></label>
      <label><span>Dates du séjour (facultatif)</span><input value={form.details} onChange={(event) => change({ details: event.target.value })} placeholder="Ex. du 3 au 5 décembre" maxLength={120} /></label>
      {roomsError && <p className="reception-note">Impossible de charger les chambres. Rechargez la page.</p>}
      <label><span>Montant reçu ({currency})</span><input type="number" min="0.01" step="0.01" max="99999999.99" value={form.amount} onChange={(event) => change({ amount: event.target.value })} required /></label>
      <label><span>Moyen de paiement</span><select value={paymentMethodId} onChange={(event) => change({ paymentMethodId: event.target.value })} required>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label>
      <label><span>Référence de transaction (facultative)</span><input value={form.reference} onChange={(event) => change({ reference: event.target.value })} maxLength={100} /></label>
      <p className="reception-note">Le montant entre dans votre caisse ouverte et figure dans votre rapport de service.</p>
      <button className="reception-button primary" disabled={sending || !methods.length}>Encaisser dans ma caisse</button>
    </form>
  </details>;
}
