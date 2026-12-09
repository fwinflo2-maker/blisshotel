'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './danger-zone.module.css';

type Archive = { name: string; size: number; modifiedAt: string };

const fmtSize = (bytes: number) => bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
const fmtDate = (value: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export default function DangerZoneSection() {
  const [archives, setArchives] = useState<Archive[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/super-admin/danger-zone');
      const data = await response.json().catch(() => null) as { archives?: Archive[]; error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? 'Chargement impossible.');
      setArchives(data?.archives ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement impossible.');
    }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function post(body: Record<string, string>) {
    const response = await fetch('/api/super-admin/danger-zone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null) as { error?: string; downloadUrl?: string; file?: string } | null;
    if (!response.ok) throw new Error(data?.error ?? 'L’opération a échoué.');
    return data;
  }

  async function exportArchive() {
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await post({ action: 'export' });
      setNotice(`Archive créée : ${data?.file}. Téléchargement lancé.`);
      if (data?.downloadUrl) window.location.assign(data.downloadUrl);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Export impossible.');
    } finally { setBusy(false); }
  }

  async function restoreArchive(file: File) {
    setRestoring(true); setError(''); setNotice('');
    try {
      const form = new FormData();
      form.append('archive', file);
      const response = await fetch('/api/super-admin/danger-zone', { method: 'POST', body: form });
      const data = await response.json().catch(() => null) as { error?: string; restored?: Record<string, number> } | null;
      if (!response.ok) throw new Error(data?.error ?? 'Restauration impossible.');
      const total = Object.values(data?.restored ?? {}).reduce((sum, n) => sum + n, 0);
      setNotice(`Restauration terminée : ${total} enregistrement(s) réimporté(s).`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Restauration impossible.');
    } finally { setRestoring(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function resetAll() {
    if (confirmText !== 'EFFACER') return;
    if (!window.confirm('DERNIÈRE VÉRIFICATION : toutes les données métier vont être supprimées définitivement. Une archive ZIP de sauvegarde sera créée automatiquement. Continuer ?')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await post({ action: 'reset', confirm: 'EFFACER' });
      setNotice(`Base remise à zéro. Archive de sauvegarde : ${data?.file} (téléchargement lancé).`);
      setConfirmText('');
      if (data?.downloadUrl) window.location.assign(data.downloadUrl);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Effacement impossible.');
    } finally { setBusy(false); }
  }

  return <div className={styles.panel}>
    <div className={styles.block}>
      <h3>Archives de sauvegarde</h3>
      <p className={styles.hint}>Chaque archive ZIP contient toutes les données métier et peut être rechargée ci-dessous pour tout restaurer.</p>
      {archives.length ? <ul className={styles.list}>
        {archives.map((archive) => <li key={archive.name}>
          <span><strong>{archive.name}</strong><small>{fmtSize(archive.size)} · {fmtDate(archive.modifiedAt)}</small></span>
          <a className={styles.link} href={`/api/super-admin/danger-zone?download=${encodeURIComponent(archive.name)}`}>Télécharger</a>
        </li>)}
      </ul> : <p className={styles.hint}>Aucune archive pour le moment.</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.button} disabled={busy || restoring} onClick={() => void exportArchive()}>Exporter une archive ZIP</button>
      </div>
    </div>

    <div className={styles.block}>
      <h3>Restaurer une archive</h3>
      <p className={styles.hint}>Recharge les données d’une archive ZIP : les tables métier actuelles sont remplacées par le contenu de l’archive. Les comptes et la configuration sont conservés.</p>
      <div className={styles.actions}>
        <input ref={fileRef} type="file" accept=".zip,application/zip" disabled={restoring || busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void restoreArchive(file); }} />
        {restoring && <span className={styles.hint}>Restauration en cours…</span>}
      </div>
    </div>

    <div className={`${styles.block} ${styles.danger}`}>
      <h3>Effacer toutes les données</h3>
      <p className={styles.hint}>Supprime <strong>définitivement</strong> toutes les données métier (réservations, clients, séjours, factures, paiements, caisse, restaurant, rapports, journal). Une archive ZIP de sauvegarde est créée automatiquement avant l’effacement et peut être restaurée ensuite.</p>
      <p className={styles.hint}><strong>Conservés :</strong> les comptes utilisateurs et profils, les rôles, permissions, moyens de paiement et la configuration de l’hôtel.</p>
      <label className={styles.confirm}>Tapez <code>EFFACER</code> pour activer le bouton
        <input type="text" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="EFFACER" autoComplete="off" />
      </label>
      <div className={styles.actions}>
        <button type="button" className={styles.dangerButton} disabled={busy || restoring || confirmText !== 'EFFACER'} onClick={() => void resetAll()}>{busy ? 'Traitement…' : 'Tout effacer et repartir de zéro'}</button>
      </div>
    </div>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
  </div>;
}
