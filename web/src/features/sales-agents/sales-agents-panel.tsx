'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatFrenchDate } from '@/components/date-input-format';
import styles from './sales-agents-panel.module.css';

type Row = { id: string; reference: string; status: string; checkInDate: string; checkOutDate: string; agentName: string; agentPhone: string; client: string; room: string | null };

const statusLabels: Record<string, string> = {
  PENDING: 'En attente', CONFIRMED: 'Confirmée', CHECKED_IN: 'En séjour', CHECKED_OUT: 'Parti', CANCELLED: 'Annulée', NO_SHOW: 'Non présenté',
};

/** Espace « Commerciales » : un bloc par commerciale avec les clients qu'elle a amenés. */
export default function SalesAgentsPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(() => {
    fetch('/api/sales-agents', { cache: 'no-store' })
      .then(async (response) => { if (!response.ok) throw new Error(); setRows((await response.json()).reservations); setFailed(false); })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (failed) return <div className={styles.panel}><p>Impossible de charger les commerciales.</p><button type="button" className={styles.retry} onClick={load}>Réessayer</button></div>;
  if (!rows) return <div className={styles.panel}><p>Chargement des commerciales…</p></div>;

  const agents = new Map<string, { name: string; phone: string; rows: Row[] }>();
  for (const row of rows) {
    const key = row.agentPhone.replace(/\D/g, '') || row.agentName.toLocaleLowerCase('fr');
    const agent = agents.get(key) ?? { name: row.agentName, phone: row.agentPhone, rows: [] };
    agent.rows.push(row);
    agents.set(key, agent);
  }
  const needle = search.trim().toLocaleLowerCase('fr');
  const visible = [...agents.entries()]
    .filter(([, agent]) => `${agent.name} ${agent.phone}`.toLocaleLowerCase('fr').includes(needle))
    .sort(([, a], [, b]) => b.rows.length - a.rows.length);

  return <div className={styles.panel}>
    <div className={styles.header}>
      <h2>Clients amenés par les commerciales</h2>
      <input type="search" aria-label="Rechercher une commerciale" placeholder="Nom ou téléphone" value={search} onChange={(event) => setSearch(event.target.value)} />
    </div>
    {!rows.length && <p>Aucun client amené par une commerciale. Cochez « Client amené par une commerciale » à la réservation.</p>}
    {visible.map(([key, agent]) => {
      const kept = agent.rows.filter((row) => row.status !== 'CANCELLED' && row.status !== 'NO_SHOW').length;
      return <details key={key} className={styles.agent}>
        <summary><strong>{agent.name}</strong><span>{agent.phone}</span><em>{kept} réservation{kept > 1 ? 's' : ''}</em></summary>
        <div className={styles.scroll}><table>
          <thead><tr><th>Client</th><th>Chambre</th><th>Séjour</th><th>Statut</th><th>Référence</th></tr></thead>
          <tbody>{agent.rows.map((row) => <tr key={row.id}><td>{row.client}</td><td>{row.room ?? '—'}</td><td>{formatFrenchDate(row.checkInDate)} → {formatFrenchDate(row.checkOutDate)}</td><td>{statusLabels[row.status] ?? row.status}</td><td>{row.reference}</td></tr>)}</tbody>
        </table></div>
      </details>;
    })}
  </div>;
}
