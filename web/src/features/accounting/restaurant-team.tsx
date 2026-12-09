'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';

type Account = { id: string; name: string; email: string; active: boolean; createdAt: string };

export default function RestaurantTeam() {
  const [users, setUsers] = useState<Account[]>([]);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/restaurant/servers');
      const data = await response.json().catch(() => null) as ({ error?: string; users?: Account[] }) | null;
      if (!response.ok || !data?.users) throw new Error(data?.error ?? `Chargement de l’équipe impossible (HTTP ${response.status}).`);
      setUsers(data.users);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement de l’équipe impossible.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/restaurant/servers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await response.json().catch(() => null) as ({ error?: string }) | null;
      if (!response.ok) throw new Error(data?.error ?? `Création impossible (HTTP ${response.status}).`);
      setForm({ name: '', email: '', password: '' });
      setNotice('Compte caissier(ère) créé.');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Création impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function patch(user: Account, body: { active?: boolean; password?: string }, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/restaurant/servers', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: user.id, ...body }) });
      const data = await response.json().catch(() => null) as ({ error?: string }) | null;
      if (!response.ok) throw new Error(data?.error ?? `Opération impossible (HTTP ${response.status}).`);
      setNotice(success);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Opération impossible.');
    } finally {
      setBusy(false);
    }
  }

  function resetPassword(user: Account) {
    const password = window.prompt(`Nouveau mot de passe pour ${user.name} (12 caractères minimum) :`);
    if (password) void patch(user, { password }, `Mot de passe de ${user.name} réinitialisé ; ses sessions ont été fermées.`);
  }

  return <section id="equipe-bar" className="accounting-panel">
    <div className="accounting-panel-title"><div><p>ÉQUIPE BAR & RESTAURANT</p><h2>Comptes caissier(ère)s</h2></div><Users size={18} /></div>
    {error && <div className="accounting-error" role="alert">{error}</div>}
    {notice && <p className="accounting-note" role="status">{notice}</p>}
    <form className="accounting-form-grid" onSubmit={(event) => void create(event)}>
      <label className="accounting-field"><span>Nom</span><input required minLength={2} maxLength={160} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></label>
      <label className="accounting-field"><span>Adresse e-mail</span><input type="email" required maxLength={191} value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} /></label>
      <label className="accounting-field"><span>Mot de passe (12 caractères min.)</span><input type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} /></label>
      <div className="accounting-form-actions"><button className="accounting-btn accounting-btn-primary" type="submit" disabled={busy}><UserPlus size={15} />Créer le compte</button></div>
    </form>
    {users.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Nom</th><th>E-mail</th><th>Statut</th><th>Actions</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}><td><strong>{user.name}</strong></td><td>{user.email}</td><td><span className={`accounting-stock-status ${user.active ? 'is-available' : 'is-uncounted'}`}>{user.active ? 'Actif' : 'Désactivé'}</span></td><td><span className="accounting-row-actions"><button type="button" className="accounting-btn" disabled={busy} onClick={() => resetPassword(user)}>Mot de passe</button><button type="button" className={`accounting-btn${user.active ? ' accounting-btn-danger' : ''}`} disabled={busy} onClick={() => void patch(user, { active: !user.active }, user.active ? `${user.name} désactivé(e).` : `${user.name} réactivé(e).`)}>{user.active ? 'Désactiver' : 'Réactiver'}</button></span></td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun compte caissier(ère) pour le moment.</p>}
  </section>;
}
