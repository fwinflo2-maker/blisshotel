'use client';

import { useState, type FormEvent } from 'react';

export type FolioCorrectionInput = { lines: { id: string; amount: string }[]; stay?: { nights: number; nightlyRate: string }; reason: string };

/** Correction d'un montant saisi par erreur, avec mise à jour de la facture et de la caisse. */
export default function FolioCorrectionForm({ lines, nights, paid, invoiced, submit }: {
  lines: { id: string; type: string; description: string; amount: string; locked?: boolean }[];
  /** Nombre de nuits actuel ; null pour une sieste, corrigée par son montant. */
  nights: number | null;
  paid: string;
  invoiced: boolean;
  submit: (input: FolioCorrectionInput, excess: number) => Promise<boolean>;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const accommodation = lines.filter((line) => line.type === 'ACCOMMODATION');
  const byNight = nights !== null && accommodation.length > 0;
  const editable = lines.filter((line) => !line.locked && !(byNight && line.type === 'ACCOMMODATION'));
  const accommodationTotal = accommodation.reduce((sum, line) => sum + Number(line.amount), 0);
  const currentRate = byNight ? String(Math.round((accommodationTotal / (nights || 1)) * 100) / 100) : '';
  const [newNights, setNewNights] = useState(String(nights ?? ''));
  const [newRate, setNewRate] = useState(currentRate);
  const stayChanged = byNight && (Number(newNights) !== nights || Number(newRate) !== Number(currentRate));
  const changed = editable.filter((line) => amounts[line.id] !== undefined && Number(amounts[line.id]) !== Number(line.amount));
  const total = editable.reduce((sum, line) => sum + Number(amounts[line.id] ?? line.amount), 0)
    + lines.filter((line) => line.locked).reduce((sum, line) => sum + Number(line.amount), 0)
    + (byNight ? (stayChanged ? Number(newNights) * Number(newRate) : accommodationTotal) : 0);
  const excess = Math.max(0, Number(paid) - total);
  const money = (value: number) => `${value.toLocaleString('fr-FR')} FCFA`;

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!changed.length && !stayChanged) return;
    setSending(true);
    const saved = await submit({
      lines: changed.map((line) => ({ id: line.id, amount: amounts[line.id] })),
      ...(stayChanged ? { stay: { nights: Number(newNights), nightlyRate: newRate } } : {}),
      reason,
    }, excess);
    setSending(false);
    if (saved) { setAmounts({}); setReason(''); }
  }

  if (!editable.length && !byNight) return null;
  return <details className="reception-panel reception-folio-correction">
    <summary><strong>Corriger le montant ou le nombre de nuits</strong><small>{invoiced ? 'La facture sera régénérée avec le nouveau total.' : 'Pour une erreur de saisie, même après le check-in.'}</small></summary>
    <form className="reception-operation-form" onSubmit={(event) => void send(event)}>
      {byNight && <>
        <label><span>Nombre de nuits</span><input type="number" min="1" max="365" step="1" value={newNights} onChange={(event) => setNewNights(event.target.value)} required /></label>
        <label><span>Tarif par nuit (FCFA)</span><input type="number" min="0.01" step="0.01" max="99999999.99" value={newRate} onChange={(event) => setNewRate(event.target.value)} required /></label>
      </>}
      {editable.map((line) => <label key={line.id}><span>{line.description} (FCFA)</span><input type="number" min="0" step="0.01" max="99999999.99" value={amounts[line.id] ?? String(Number(line.amount))} onChange={(event) => setAmounts((current) => ({ ...current, [line.id]: event.target.value }))} required /></label>)}
      <label><span>Motif de la correction</span><input value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={300} required placeholder="Ex. erreur de saisie au check-in" /></label>
      <p className="reception-note">Nouveau total : {money(total)}.{excess > 0 ? ` ${money(excess)} seront retirés de votre caisse.` : total > Number(paid) ? ` Reste à encaisser : ${money(total - Number(paid))}.` : ''}</p>
      <button className="reception-button primary" disabled={sending || (!changed.length && !stayChanged)}>{invoiced ? 'Corriger et régénérer la facture' : 'Enregistrer la correction'}</button>
    </form>
  </details>;
}
