'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, PackageOpen, Plus, Trash2, Warehouse } from 'lucide-react';

type Operation = 'PURCHASE' | 'TO_SALES' | 'TO_MAIN';
type Depot = 'MAIN' | 'SALES';
type DepotItem = { id: string; code: string | null; name: string; category: string; active: boolean; deleted: boolean; isDrink: boolean; stockUnit: string | null; purchasePrice: string | null; price: string; stockQuantity: string | null; mainStockQuantity: string | null; stockAlertAt: string | null };
type DepotMovement = { id: string; type: string; depot: Depot; quantity: string; previousQuantity: string | null; resultingQuantity: string | null; unitCost: string | null; reference: string | null; note: string | null; createdByName: string; createdAt: string; menuItem: { id: string; name: string; stockUnit: string | null } };
type DepotsResponse = { canManage: boolean; depots: Record<Depot, { label: string; valuation: string; tracked: number }>; items: DepotItem[]; movements: DepotMovement[] };
type Line = { key: number; menuItemId: string; quantity: string; unitCost: string };

const depotLabels: Record<Depot, string> = { MAIN: 'Dépôt principal', SALES: 'Dépôt ventes Blisshotel' };
const operationLabels: Record<Operation, string> = { PURCHASE: 'Achat → dépôt principal', TO_SALES: 'Transfert principal → ventes', TO_MAIN: 'Retour ventes → principal' };
const movementLabels: Record<string, string> = { SUPPLY: 'Achat', TRANSFER_OUT: 'Transfert sortant', TRANSFER_IN: 'Transfert reçu', ADJUSTMENT: 'Stock initial / ajustement', LOSS: 'Perte', INTERNAL_USE: 'Consommation interne', COUNT: 'Inventaire', SALE: 'Vente', REVERSAL: 'Annulation' };
const money = (value: string | number | null) => value === null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(Number(value));
const qty = (value: string | null, unit: string | null) => value === null ? '—' : `${Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${unit ?? ''}`.trim();

let lineSeed = 1;
const emptyLine = (): Line => ({ key: lineSeed++, menuItemId: '', quantity: '', unitCost: '' });

export default function RestaurantDepots() {
  const [data, setData] = useState<DepotsResponse | null>(null);
  const [operation, setOperation] = useState<Operation>('TO_SALES');
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()]);
  const [form, setForm] = useState({ reference: '', supplier: '', note: '', updatePurchasePrice: true });
  const [filter, setFilter] = useState<'DRINKS' | 'ALL'>('DRINKS');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/restaurant/stock/transfers');
      const payload = await response.json().catch(() => null) as ({ error?: string } & DepotsResponse) | null;
      if (!response.ok || !payload) throw new Error(payload?.error ?? `Chargement des dépôts impossible (HTTP ${response.status}).`);
      setData(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement des dépôts impossible.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const items = useMemo(() => (data?.items ?? []).filter((item) => !item.deleted), [data]);
  const shownItems = filter === 'DRINKS' ? items.filter((item) => item.isDrink) : items;
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const sourceDepot: Depot | null = operation === 'TO_SALES' ? 'MAIN' : operation === 'TO_MAIN' ? 'SALES' : null;
  const available = (item: DepotItem | undefined, depot: Depot | null) => !item || !depot ? null : depot === 'MAIN' ? item.mainStockQuantity : item.stockQuantity;
  const selectable = sourceDepot ? items.filter((item) => Number(available(item, sourceDepot) ?? 0) > 0) : items;
  const purchaseTotal = operation === 'PURCHASE' ? lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitCost) || 0), 0) : 0;
  const trackedItems = items.filter((item) => item.mainStockQuantity !== null || item.stockQuantity !== null);
  const lowStockItems = items.filter((item) => item.stockQuantity !== null
    && item.stockAlertAt !== null
    && Number(item.stockQuantity) <= Number(item.stockAlertAt));
  const emptyStockItems = items.filter((item) => item.stockQuantity !== null && Number(item.stockQuantity) <= 0);
  const periodPurchases = data?.movements.filter((movement) => movement.type === 'SUPPLY') ?? [];
  const periodTransfers = data?.movements.filter((movement) => movement.type === 'TRANSFER_IN' || movement.type === 'TRANSFER_OUT') ?? [];
  const purchaseAmount = periodPurchases.reduce((sum, movement) => sum + Number(movement.quantity) * Number(movement.unitCost ?? 0), 0);

  function changeOperation(next: Operation) {
    setOperation(next); setLines([emptyLine()]); setError(''); setNotice('');
  }

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line;
      const next = { ...line, ...patch };
      if (patch.menuItemId && operation === 'PURCHASE' && !line.unitCost) next.unitCost = itemById.get(patch.menuItemId)?.purchasePrice ?? '';
      return next;
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filled = lines.filter((line) => line.menuItemId);
    if (!filled.length) { setError('Ajoutez au moins un produit.'); return; }
    for (const line of filled) {
      const item = itemById.get(line.menuItemId);
      if (!(Number(line.quantity) > 0)) { setError(`Quantité invalide pour ${item?.name ?? 'un produit'}.`); return; }
      const stock = available(item, sourceDepot);
      if (sourceDepot && Number(line.quantity) > Number(stock ?? 0)) { setError(`Stock insuffisant pour ${item?.name} au ${depotLabels[sourceDepot].toLowerCase()} (${qty(stock, item?.stockUnit ?? null)}).`); return; }
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/restaurant/stock/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation,
          lines: filled.map((line) => ({ menuItemId: line.menuItemId, quantity: Number(line.quantity), unitCost: operation === 'PURCHASE' && line.unitCost !== '' ? Number(line.unitCost) : null })),
          reference: form.reference || undefined,
          supplier: operation === 'PURCHASE' ? form.supplier || undefined : undefined,
          note: form.note || undefined,
          updatePurchasePrice: form.updatePurchasePrice,
        }),
      });
      const payload = await response.json().catch(() => null) as { error?: string; reference?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? `Opération refusée (HTTP ${response.status}).`);
      setNotice(`${operationLabels[operation]} enregistré · ${filled.length} produit(s) · réf. ${payload?.reference ?? ''}.`);
      setLines([emptyLine()]);
      setForm((current) => ({ ...current, reference: '', note: '' }));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Opération impossible.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section id="etat-comptable-bliss" className="accounting-panel">
      <div className="accounting-panel-title"><div><p>ÉTAT COMPTABLE · BLISS HÔTEL</p><h2>Inventaire du bar &amp; restaurant</h2></div><Warehouse size={18} /></div>
      {data && <div className="accounting-inventory-summary">
        <div><span>Valeur dépôt principal</span><strong>{money(data.depots.MAIN.valuation)}</strong></div>
        <div><span>Valeur dépôt ventes</span><strong>{money(data.depots.SALES.valuation)}</strong></div>
        <div className={lowStockItems.length || emptyStockItems.length ? 'has-alert' : ''}><span>Stocks à vérifier</span><strong>{lowStockItems.length + emptyStockItems.length}</strong></div>
        <div><span>Produits suivis</span><strong>{trackedItems.length}</strong></div>
      </div>}
      {data && <div className="accounting-restaurant-summary">
        <div><span>Achats affichés</span><strong>{money(purchaseAmount)}</strong></div>
        <div><span>Mouvements d’achat</span><strong>{periodPurchases.length}</strong></div>
        <div><span>Transferts affichés</span><strong>{periodTransfers.length}</strong></div>
        <div><span>Stocks épuisés</span><strong>{emptyStockItems.length}</strong></div>
      </div>}
      <p className="accounting-note">Cet état comptable se trouve dans « Bar &amp; restaurant ». Il couvre les achats, les transferts, les stocks du dépôt principal, les stocks du dépôt ventes et les produits à vérifier.</p>
      {trackedItems.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Produit</th><th>Dépôt principal</th><th>Dépôt ventes</th><th>Prix d’achat</th><th>Valeur totale</th><th>État</th></tr></thead><tbody>{trackedItems.map((item) => {
        const mainQuantity = Number(item.mainStockQuantity ?? 0);
        const salesQuantity = Number(item.stockQuantity ?? 0);
        const totalQuantity = mainQuantity + salesQuantity;
        const low = item.stockAlertAt !== null && item.stockQuantity !== null && salesQuantity <= Number(item.stockAlertAt);
        const empty = item.stockQuantity !== null && salesQuantity <= 0;
        const state = empty ? 'Épuisé' : low ? 'Stock faible' : 'Disponible';
        const stateClass = empty ? 'is-empty' : low ? 'is-low' : 'is-available';
        return <tr key={item.id}>
          <td><strong>{item.name}</strong>{item.code && !item.code.startsWith('PRD-') && <small>{item.code}</small>}</td>
          <td>{qty(item.mainStockQuantity, item.stockUnit)}</td>
          <td>{qty(item.stockQuantity, item.stockUnit)}</td>
          <td>{money(item.purchasePrice)}</td>
          <td>{item.purchasePrice ? money(totalQuantity * Number(item.purchasePrice)) : '—'}</td>
          <td><span className={`accounting-stock-status ${stateClass}`}>{state}</span></td>
        </tr>;
      })}</tbody></table></div> : <p className="accounting-empty">Aucun stock n’est encore suivi. Enregistrez un achat ou configurez un inventaire.</p>}
      <div className="accounting-form-actions">
        <a className="accounting-refresh accounting-inventory-jump" href="/comptabilite/inventaire"><PackageOpen className="h-4 w-4" />Gérer l’inventaire comptable</a>
      </div>
    </section>
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>BAR & RESTAURANT · DÉPÔTS</p><h2>Dépôt principal et dépôt ventes Blisshotel</h2></div><Warehouse size={18} /></div>
      {data && <div className="accounting-inventory-summary">
        <div><span>{depotLabels.MAIN} · valeur d’achat</span><strong>{money(data.depots.MAIN.valuation)}</strong></div>
        <div><span>{depotLabels.MAIN} · produits suivis</span><strong>{data.depots.MAIN.tracked}</strong></div>
        <div><span>{depotLabels.SALES} · valeur d’achat</span><strong>{money(data.depots.SALES.valuation)}</strong></div>
        <div><span>{depotLabels.SALES} · produits suivis</span><strong>{data.depots.SALES.tracked}</strong></div>
      </div>}
      <p className="accounting-note">Les achats entrent au dépôt principal. Le bar vend uniquement depuis le dépôt ventes Blisshotel : transférez-y les boissons avant le service. Valeurs calculées au dernier prix d’achat connu.</p>
      {error && <div className="accounting-error" role="alert">{error}</div>}
      {notice && <p className="accounting-note" role="status">{notice}</p>}
    </section>

    {data?.canManage && <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>OPÉRATION DE STOCK</p><h2>Achats et transferts entre dépôts</h2></div><ArrowLeftRight size={18} /></div>
      <form onSubmit={submit}>
        <div className="accounting-form-grid">
          <label className="accounting-field"><span>Opération</span><select value={operation} onChange={(event) => changeOperation(event.target.value as Operation)}>{(Object.keys(operationLabels) as Operation[]).map((key) => <option key={key} value={key}>{operationLabels[key]}</option>)}</select></label>
          <label className="accounting-field"><span>{operation === 'PURCHASE' ? 'N° de facture / bon' : 'Référence du bon'}</span><input maxLength={100} value={form.reference} placeholder="Générée si vide" onChange={(event) => setForm((current) => ({ ...current, reference: event.target.value }))} /></label>
          {operation === 'PURCHASE' && <label className="accounting-field"><span>Fournisseur</span><input maxLength={160} value={form.supplier} placeholder="Facultatif" onChange={(event) => setForm((current) => ({ ...current, supplier: event.target.value }))} /></label>}
          <label className="accounting-field"><span>Note</span><input maxLength={400} value={form.note} placeholder="Facultatif" onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} /></label>
        </div>
        <div className="accounting-table-wrap"><table><thead><tr><th>Produit</th><th>{sourceDepot ? `Disponible (${depotLabels[sourceDepot]})` : 'Stock dépôt principal'}</th><th>Quantité</th>{operation === 'PURCHASE' && <><th>Coût unitaire (FCFA)</th><th>Montant</th></>}<th></th></tr></thead><tbody>{lines.map((line) => {
          const item = itemById.get(line.menuItemId);
          return <tr key={line.key}>
            <td><select className="accounting-cell-input" value={line.menuItemId} onChange={(event) => updateLine(line.key, { menuItemId: event.target.value })}><option value="">Choisir un produit</option>{selectable.map((candidate) => <option key={candidate.id} value={candidate.id} disabled={lines.some((other) => other.key !== line.key && other.menuItemId === candidate.id)}>{candidate.name}{candidate.code && !candidate.code.startsWith('PRD-') ? ` (${candidate.code})` : ''}</option>)}</select></td>
            <td>{item ? qty(sourceDepot ? available(item, sourceDepot) : item.mainStockQuantity, item.stockUnit) : '—'}</td>
            <td><input className="accounting-cell-input accounting-cell-input-sm" type="number" min="0.01" step="0.01" value={line.quantity} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} /></td>
            {operation === 'PURCHASE' && <><td><input className="accounting-cell-input accounting-cell-input-sm" type="number" min="0" step="1" value={line.unitCost} placeholder="—" onChange={(event) => updateLine(line.key, { unitCost: event.target.value })} /></td><td>{money((Number(line.quantity) || 0) * (Number(line.unitCost) || 0))}</td></>}
            <td>{lines.length > 1 && <button type="button" className="accounting-btn accounting-btn-danger" aria-label="Retirer la ligne" onClick={() => setLines((current) => current.filter((other) => other.key !== line.key))}><Trash2 size={13} /></button>}</td>
          </tr>;
        })}</tbody></table></div>
        <div className="accounting-form-actions">
          <button type="button" className="accounting-btn" disabled={lines.length >= 100} onClick={() => setLines((current) => [...current, emptyLine()])}><Plus size={14} />Ajouter une ligne</button>
          {operation === 'PURCHASE' && <label className="accounting-field-hint"><input type="checkbox" checked={form.updatePurchasePrice} onChange={(event) => setForm((current) => ({ ...current, updatePurchasePrice: event.target.checked }))} /> Mettre à jour le prix d’achat des produits</label>}
          {operation === 'PURCHASE' && <small className="accounting-field-hint">Total achat : <strong>{money(purchaseTotal)}</strong></small>}
          <button type="submit" className="accounting-btn accounting-btn-primary" disabled={busy || !items.length}>Enregistrer</button>
        </div>
        {sourceDepot && selectable.length === 0 && <p className="accounting-note">Aucun produit en stock au {depotLabels[sourceDepot].toLowerCase()}. Enregistrez d’abord un achat ou importez un stock initial.</p>}
      </form>
    </section>}

    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>ÉTAT DES DÉPÔTS</p><h2>Stock par produit</h2></div><select className="accounting-cell-input accounting-cell-input-sm" value={filter} onChange={(event) => setFilter(event.target.value as 'DRINKS' | 'ALL')}><option value="DRINKS">Boissons</option><option value="ALL">Tous les produits</option></select></div>
      {shownItems.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Produit</th><th>Dépôt principal</th><th>Dépôt ventes</th><th>Total</th><th>Prix d’achat</th><th>Valeur totale</th></tr></thead><tbody>{shownItems.map((item) => {
        const total = item.mainStockQuantity === null && item.stockQuantity === null ? null : Number(item.mainStockQuantity ?? 0) + Number(item.stockQuantity ?? 0);
        const low = item.stockAlertAt !== null && item.stockQuantity !== null && Number(item.stockQuantity) <= Number(item.stockAlertAt);
        return <tr key={item.id} className={item.active ? '' : 'is-inactive'}>
          <td><strong>{item.name}</strong>{item.code && !item.code.startsWith('PRD-') && <small>{item.code}</small>}</td>
          <td>{qty(item.mainStockQuantity, item.stockUnit)}</td>
          <td>{qty(item.stockQuantity, item.stockUnit)}{low && <small><span className="accounting-stock-status is-empty">Stock bar faible</span></small>}</td>
          <td><strong>{total === null ? '—' : qty(String(total), item.stockUnit)}</strong></td>
          <td>{money(item.purchasePrice)}</td>
          <td>{total !== null && item.purchasePrice ? money(total * Number(item.purchasePrice)) : '—'}</td>
        </tr>;
      })}</tbody></table></div> : <p className="accounting-empty">Aucun produit. Importez la carte dans « Carte &amp; produits ».</p>}
    </section>

    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>HISTORIQUE</p><h2>Achats et transferts récents</h2></div></div>
      {data?.movements.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Référence</th><th>Produit</th><th>Mouvement</th><th>Dépôt</th><th>Quantité</th><th>Avant → après</th><th>Coût unitaire</th><th>Par</th></tr></thead><tbody>{data.movements.slice(0, 80).map((movement) => <tr key={movement.id}>
        <td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(movement.createdAt))}</td>
        <td>{movement.reference ?? '—'}{movement.note && <small>{movement.note}</small>}</td>
        <td><strong>{movement.menuItem.name}</strong></td>
        <td>{movementLabels[movement.type] ?? movement.type}</td>
        <td>{depotLabels[movement.depot]}</td>
        <td>{qty(movement.quantity, movement.menuItem.stockUnit)}</td>
        <td>{movement.previousQuantity ?? '—'} → {movement.resultingQuantity ?? '—'}</td>
        <td>{money(movement.unitCost)}</td>
        <td>{movement.createdByName}</td>
      </tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun achat ni transfert enregistré.</p>}
    </section>
  </>;
}
