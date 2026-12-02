'use client';

import { useCallback, useEffect, useState } from 'react';
import { BedDouble, RefreshCw } from 'lucide-react';
import styles from './owner-overview.module.css';

type RoomRates = {
  id: string;
  number: string;
  floor: string | null;
  category: string;
  status: string;
  nightlyRateMin: string | null;
  nightlyRateMax: string | null;
  siestaRateMin: string | null;
  siestaRateMax: string | null;
  reservations: { past: number; current: number; future: number };
};

type Scope = 'past' | 'current' | 'future';

const SCOPE_LABELS: { id: Scope; label: string; hint: string }[] = [
  { id: 'past', label: 'Anciens', hint: 'séjours terminés, caisse et commissions' },
  { id: 'current', label: 'En cours', hint: 'clients actuellement hébergés' },
  { id: 'future', label: 'À venir', hint: 'nouvelles réservations' },
];

const ratePattern = '^(?:0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$';

function RoomRateRow({ room, currency, onSaved, onError }: {
  room: RoomRates;
  currency: string;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [stayMin, setStayMin] = useState(room.nightlyRateMin ?? '');
  const [stayMax, setStayMax] = useState(room.nightlyRateMax ?? '');
  const [siestaMin, setSiestaMin] = useState(room.siestaRateMin ?? '');
  const [siestaMax, setSiestaMax] = useState(room.siestaRateMax ?? '');
  const [applyRate, setApplyRate] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [saving, setSaving] = useState(false);

  const moneyLabel = currency === 'XAF' ? 'FCFA' : currency;
  const scopeCount = room.reservations.past + room.reservations.current + room.reservations.future;

  async function submit() {
    if (applyRate && !scopes.length) {
      onError('Choisissez au moins une portée (anciens, en cours ou à venir) pour appliquer le nouveau tarif.');
      return;
    }
    setSaving(true);
    onError('');
    try {
      const response = await fetch('/api/owner/room-rates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: room.id,
          nightlyRateMin: stayMin,
          nightlyRateMax: stayMax,
          siestaRateMin: siestaMin,
          siestaRateMax: siestaMax,
          ...(applyRate ? { applyRate, scopes } : {}),
        }),
      });
      const data = await response.json().catch(() => null) as ({
        error?: string;
        repriced?: number;
        skippedSiesta?: number;
        accommodationLinesUpdated?: number;
        invoicesUpdated?: number;
        commissionsAdjusted?: number;
        bonusesAdjusted?: number;
      } | null);
      if (!response.ok) throw new Error(data?.error ?? 'La modification tarifaire a été refusée.');
      const parts = [`Tarifs de la chambre ${room.number} enregistrés.`];
      if (applyRate) {
        parts.push(`${data?.repriced ?? 0} réservation(s) recalculée(s) au tarif ${applyRate} ${moneyLabel}.`);
        const extras = [
          data?.accommodationLinesUpdated ? `${data.accommodationLinesUpdated} ligne(s) de folio` : null,
          data?.invoicesUpdated ? `${data.invoicesUpdated} facture(s)` : null,
          data?.commissionsAdjusted ? `${data.commissionsAdjusted} commission(s)` : null,
          data?.bonusesAdjusted ? `${data.bonusesAdjusted} bonus` : null,
        ].filter(Boolean).join(', ');
        if (extras) parts.push(`Mis à jour : ${extras}.`);
        if (data?.skippedSiesta) parts.push(`${data.skippedSiesta} sieste(s) non concernée(s) par le tarif de nuitée.`);
      }
      onSaved(parts.join(' '));
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : 'La modification tarifaire a échoué.');
    } finally {
      setSaving(false);
    }
  }

  return <tr>
    <td><strong>Ch. {room.number}</strong><small>{room.category}{room.floor ? ` · étage ${room.floor}` : ''} · {room.status === 'OCCUPIED' ? 'occupée' : room.status === 'DIRTY' ? 'à nettoyer' : room.status === 'OUT_OF_SERVICE' ? 'hors service' : 'disponible'}</small></td>
    <td><small>Séjour min / max ({moneyLabel})</small><span className={styles.rateInputs}><input value={stayMin} onChange={(event) => setStayMin(event.target.value)} inputMode="decimal" pattern={ratePattern} placeholder="min" aria-label={`Tarif minimum chambre ${room.number}`} /><input value={stayMax} onChange={(event) => setStayMax(event.target.value)} inputMode="decimal" pattern={ratePattern} placeholder="max" aria-label={`Tarif maximum chambre ${room.number}`} /></span></td>
    <td><small>Sieste min / max ({moneyLabel})</small><span className={styles.rateInputs}><input value={siestaMin} onChange={(event) => setSiestaMin(event.target.value)} inputMode="decimal" pattern={ratePattern} placeholder="min" aria-label={`Tarif sieste minimum chambre ${room.number}`} /><input value={siestaMax} onChange={(event) => setSiestaMax(event.target.value)} inputMode="decimal" pattern={ratePattern} placeholder="max" aria-label={`Tarif sieste maximum chambre ${room.number}`} /></span></td>
    <td><small>Nouveau tarif / nuit ({moneyLabel})</small><input className={styles.rateApply} value={applyRate} onChange={(event) => setApplyRate(event.target.value)} inputMode="decimal" pattern={ratePattern} placeholder="ex. 30000" aria-label={`Nouveau tarif par nuit chambre ${room.number}`} /></td>
    <td><small>Portée de l’application{scopeCount ? ` · ${scopeCount} séjour(s)` : ''}</small><span className={styles.scopeChecks}>{SCOPE_LABELS.map((scope) => <label key={scope.id} title={scope.hint}><input type="checkbox" checked={scopes.includes(scope.id)} disabled={!applyRate} onChange={(event) => setScopes((current) => event.target.checked ? [...current, scope.id] : current.filter((item) => item !== scope.id))} />{scope.label}</label>)}</span>{scopeCount > 0 && <small>{room.reservations.past} ancien(s) · {room.reservations.current} en cours · {room.reservations.future} à venir</small>}</td>
    <td><button className={styles.printButton} type="button" onClick={() => void submit()} disabled={saving}>{saving ? '…' : 'Appliquer'}</button></td>
  </tr>;
}

export default function OwnerRoomRates({ currency, onApplied }: { currency: string; onApplied?: () => void }) {
  const [rooms, setRooms] = useState<RoomRates[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/owner/room-rates', { cache: 'no-store' });
      const data = await response.json().catch(() => null) as ({ rooms?: RoomRates[]; error?: string } | null);
      if (!response.ok || !data?.rooms) throw new Error(data?.error ?? 'Impossible de charger les tarifs des chambres.');
      setRooms(data.rooms);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible de charger les tarifs des chambres.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  return <section className={styles.panel}>
    <div className={styles.panelHead}>
      <div><p>TARIFICATION</p><h3>Prix des chambres</h3></div>
      <div className={styles.panelHeadActions}>
        <button className={styles.refresh} type="button" onClick={() => void load()} disabled={busy} aria-label="Actualiser les tarifs"><RefreshCw size={14} /></button>
        <BedDouble size={18} />
      </div>
    </div>
    <p className={styles.note}>Modifiez la fourchette autorisée de chaque chambre. En saisissant un « nouveau tarif / nuit » et en choisissant une portée, le tarif est appliqué automatiquement aux réservations concernées : folios, factures, encaissements de caisse, commissions et bonus sont recalculés.</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.note} role="status"><strong>{notice}</strong></p>}
    {!rooms && !error && <p className={styles.loading}>Chargement des tarifs…</p>}
    {rooms && <div className={styles.tableWrap}>
      <table>
        <thead><tr><th>Chambre</th><th>Séjour · min / max</th><th>Sieste · min / max</th><th>Nouveau tarif / nuit</th><th>Portée</th><th /></tr></thead>
        <tbody>
          {rooms.map((room) => <RoomRateRow key={`${room.id}-${room.nightlyRateMin}-${room.nightlyRateMax}-${room.siestaRateMin}-${room.siestaRateMax}`} room={room} currency={currency}
            onSaved={(message) => { setNotice(message); setError(''); void load(); onApplied?.(); }}
            onError={setError} />)}
        </tbody>
      </table>
    </div>}
  </section>;
}
