'use client';

import { useState } from 'react';
import styles from './bonus-payout-button.module.css';

export default function BonusPayoutButton({
  userId,
  name,
  balance,
  onPaid,
}: {
  userId: string;
  name: string;
  balance: string;
  onPaid: (newBalance: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (Number(balance) <= 0) return null;

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/reception-bonus-payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          ...(amount.trim() ? { amount: amount.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          idempotencyKey: `BONUS-PAYOUT-UI-${userId}-${Date.now()}`,
        }),
      });
      const result = await response.json().catch(() => null) as { error?: string; balance?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? 'Le versement a échoué.');
      onPaid(result?.balance ?? '0.00');
      setOpen(false);
      setAmount('');
      setNote('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Le versement a échoué.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className={styles.button} onClick={() => { setOpen(true); setError(''); }}>
      Verser · solde {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF' }).format(Number(balance))}
    </button>
    {open && <div className={styles.backdrop} role="presentation" onClick={() => !busy && setOpen(false)}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="bonus-payout-title" onClick={(event) => event.stopPropagation()}>
        <h3 id="bonus-payout-title">Verser le bonus à {name}</h3>
        <p>Le montant sera déduit de la caisse et tracé au journal d’audit.</p>
        <label>Montant à verser (XAF) — vide = solde total {balance}
          <input type="number" min="0.01" step="0.01" max={balance} value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={balance} />
        </label>
        <label>Note (optionnel)
          <input type="text" maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ex. prime du mois" />
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" disabled={busy} onClick={() => setOpen(false)}>Annuler</button>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void submit()}>{busy ? 'Versement…' : 'Confirmer le versement'}</button>
        </div>
      </div>
    </div>}
  </>;
}
