'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { PackageOpen, Search } from 'lucide-react';

type MenuCategory = 'FOOD' | 'DRINK' | 'BREAKFAST' | 'SOFT_DRINK' | 'JUICE' | 'WATER' | 'BEER' | 'WINE' | 'WHISKY' | 'SPIRIT' | 'COCKTAIL' | 'STARTER' | 'DESSERT' | 'OTHER';
type StockCountSnapshot = { quantity: string; previousQuantity: string | null; countedBy: string; createdAt: string; note: string | null };
type StockItem = { id: string; name: string; category: MenuCategory; billingUnit: 'ITEM' | 'ROOM_NIGHT'; active: boolean; stockQuantity: string | null; stockUnit: string | null; stockAlertAt: string | null; lastCount: StockCountSnapshot | null; todayCount: StockCountSnapshot | null };
type StockMovement = { id: string; type: 'SUPPLY' | 'SALE' | 'LOSS' | 'INTERNAL_USE' | 'ADJUSTMENT' | 'COUNT' | 'REVERSAL' | 'TRANSFER_OUT' | 'TRANSFER_IN'; quantity: string; previousQuantity: string | null; resultingQuantity: string | null; reference: string | null; note: string | null; createdByName: string; createdAt: string; menuItem: { id: string; name: string; stockUnit: string | null } };
type StockMovementType = 'SUPPLY' | 'LOSS' | 'INTERNAL_USE';

const categoryLabels: Record<MenuCategory, string> = { FOOD: 'Plats', DRINK: 'Boissons', BREAKFAST: 'Petit-déjeuner', SOFT_DRINK: 'Boissons gazeuses', JUICE: 'Jus', WATER: 'Eaux', BEER: 'Bières', WINE: 'Vins', WHISKY: 'Whiskys', SPIRIT: 'Spiritueux', COCKTAIL: 'Cocktails', STARTER: 'Entrées', DESSERT: 'Desserts', OTHER: 'Autres produits' };
const inventoryGroups: { name: string; categories: MenuCategory[] }[] = [
  { name: 'Bar', categories: ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'] },
  { name: 'Restaurant', categories: ['FOOD', 'STARTER', 'DESSERT', 'BREAKFAST'] },
  { name: 'Autres produits', categories: ['OTHER'] },
];
const stockMovementLabels: Record<StockMovement['type'], string> = { SUPPLY: 'Approvisionnement', SALE: 'Vente', LOSS: 'Perte', INTERNAL_USE: 'Consommation interne', ADJUSTMENT: 'Ajustement', COUNT: 'Inventaire physique', REVERSAL: 'Annulation', TRANSFER_OUT: 'Transfert sortant', TRANSFER_IN: 'Transfert reçu' };
const defaultStockUnit = (category: MenuCategory) => ['DRINK', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL'].includes(category) ? 'bouteille(s)' : 'unité(s)';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json().catch(() => null) as ({ error?: string } & T) | null;
  if (!response.ok) throw new Error(data?.error ?? `La requête a échoué (HTTP ${response.status}).`);
  if (!data) throw new Error('Réponse vide du serveur.');
  return data;
}

export default function RestaurantStockManager() {
  const [items, setItems] = useState<StockItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { quantity: string; unit: string; alertAt: string; note: string }>>({});
  const [productSearch, setProductSearch] = useState('');
  const [movementForm, setMovementForm] = useState({ menuItemId: '', type: 'SUPPLY' as StockMovementType, quantity: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const inventoryItems = items.filter((item) => item.billingUnit === 'ITEM' && (item.active || item.stockQuantity !== null));
  const movementItem = inventoryItems.find((item) => item.id === movementForm.menuItemId) ?? inventoryItems[0] ?? null;
  const trackedCount = inventoryItems.filter((item) => item.stockQuantity !== null).length;
  const needsAttention = inventoryItems.filter((item) => item.stockQuantity === null || Number(item.stockQuantity) <= 0 || (item.stockAlertAt !== null && Number(item.stockQuantity) <= Number(item.stockAlertAt))).length;
  const countedToday = inventoryItems.filter((item) => item.todayCount !== null).length;
  const normalizedSearch = productSearch.trim().toLocaleLowerCase('fr-FR');
  const matchesProduct = (item: StockItem, groupName: string) => !normalizedSearch || `${groupName} ${item.name} ${categoryLabels[item.category]}`.toLocaleLowerCase('fr-FR').includes(normalizedSearch);
  const visibleInventoryCount = inventoryGroups.reduce((count, group) => count + inventoryItems.filter((item) => group.categories.includes(item.category) && matchesProduct(item, group.name)).length, 0);

  const load = useCallback(async () => {
    try {
      const [stock, history] = await Promise.all([
        api<{ date: string; items: StockItem[] }>('/api/restaurant/stock'),
        api<{ movements: StockMovement[] }>('/api/restaurant/stock/movements'),
      ]);
      setItems(stock.items);
      setMovements(history.movements);
      setDrafts((current) => Object.fromEntries(stock.items.map((item) => [item.id, current[item.id] ?? { quantity: '', unit: item.stockUnit ?? defaultStockUnit(item.category), alertAt: item.stockAlertAt ?? '', note: '' }])));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement des stocks impossible.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    const refresh = window.setInterval(() => { void load().catch(() => undefined); }, 30000);
    return () => { window.clearTimeout(timer); window.clearInterval(refresh); };
  }, [load]);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(success); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Opération impossible.'); }
    finally { setBusy(false); }
  }

  function saveStockCount(item: StockItem) {
    const draft = drafts[item.id];
    if (!draft || draft.quantity === '' || !draft.unit.trim()) { setError('Indiquez la quantité comptée et son unité.'); return; }
    void run(async () => {
      await api('/api/restaurant/stock', { method: 'POST', body: JSON.stringify({ menuItemId: item.id, quantity: Number(draft.quantity), unit: draft.unit.trim(), alertAt: draft.alertAt === '' ? undefined : Number(draft.alertAt), note: draft.note }) });
      setDrafts((current) => ({ ...current, [item.id]: { ...(current[item.id] ?? draft), quantity: '', note: '' } }));
    }, `Inventaire enregistré pour ${item.name}.`);
  }

  function saveStockMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const item = inventoryItems.find((candidate) => candidate.id === movementForm.menuItemId) ?? inventoryItems[0];
    const { type, quantity, note } = movementForm;
    if (!item) { setError('Ajoutez un produit au catalogue avant d’enregistrer un mouvement.'); return; }
    if (!quantity || Number(quantity) <= 0) { setError('Indiquez une quantité de mouvement supérieure à zéro.'); return; }
    if (item.stockQuantity === null && type !== 'SUPPLY') { setError('Définissez le stock initial par inventaire ou approvisionnement.'); return; }
    void run(async () => {
      await api('/api/restaurant/stock/movements', { method: 'POST', body: JSON.stringify({ menuItemId: item.id, type, quantity: Number(quantity), note }) });
      setMovementForm((current) => ({ ...current, quantity: '', note: '' }));
    }, type === 'SUPPLY' ? `Approvisionnement enregistré pour ${item.name}.` : type === 'LOSS' ? `Perte enregistrée pour ${item.name}.` : `Consommation interne enregistrée pour ${item.name}.`);
  }

  return <>
    {error && <div className="accounting-error" role="alert">{error}</div>}
    {notice && <p className="accounting-note" role="status">{notice}</p>}
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>ÉTAT DU STOCK</p><h2>Produits suivis</h2></div><PackageOpen size={18} /></div>
      <div className="accounting-inventory-summary">
        <div><span>Produits suivis</span><strong>{inventoryItems.length}</strong></div>
        <div><span>Stock initial défini</span><strong>{trackedCount} / {inventoryItems.length}</strong></div>
        <div className={needsAttention ? 'has-alert' : ''}><span>À vérifier</span><strong>{needsAttention}</strong></div>
        <div className={countedToday < inventoryItems.length ? 'has-alert' : ''}><span>Comptés aujourd’hui</span><strong>{countedToday} / {inventoryItems.length}</strong></div>
      </div>
    </section>
    <section id="etat-comptable-bliss" className="accounting-panel accounting-inventory-counts">
      <div className="accounting-panel-title"><div><p>COMPTAGE PHYSIQUE</p><h2>Quantités réellement présentes</h2></div></div>
      <div className="accounting-inventory-toolbar">
        <label className="accounting-inventory-search">
          <Search size={16} aria-hidden="true" />
          <span className="accounting-sr-only">Rechercher un produit ou une catégorie</span>
          <input type="search" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Rechercher un produit ou une catégorie" />
        </label>
        <span className="accounting-inventory-result-count" aria-live="polite">{visibleInventoryCount} produit(s)</span>
      </div>
      {inventoryItems.length ? inventoryGroups.map((group) => {
        const groupItems = inventoryItems.filter((item) => group.categories.includes(item.category) && matchesProduct(item, group.name));
        if (!groupItems.length) return null;
        return <section className="accounting-panel accounting-inventory-group" key={group.name}>
          <div className="accounting-panel-title"><div><p>INVENTAIRE PHYSIQUE</p><h3>{group.name} · {groupItems.length} produit(s)</h3></div></div>
          <div className="accounting-table-wrap"><table className="accounting-inventory-count-table"><thead><tr><th>Catégorie</th><th>Produit</th><th>Stock actuel</th><th>Quantité comptée</th><th>Unité</th><th>Seuil d’alerte</th><th>Observation</th><th>Action</th></tr></thead><tbody>{groupItems.map((item) => {
            const draft = drafts[item.id] ?? { quantity: '', unit: item.stockUnit ?? defaultStockUnit(item.category), alertAt: item.stockAlertAt ?? '', note: '' };
            const low = item.stockQuantity !== null && item.stockAlertAt !== null && Number(item.stockQuantity) <= Number(item.stockAlertAt);
            const state = item.stockQuantity === null ? 'is-uncounted' : Number(item.stockQuantity) <= 0 || low ? 'is-empty' : 'is-available';
            const stateLabel = item.stockQuantity === null ? 'À inventorier' : Number(item.stockQuantity) <= 0 ? 'Épuisé' : low ? 'Stock faible' : 'Disponible';
            return <tr key={item.id}>
              <td>{categoryLabels[item.category]}</td>
              <td><strong>{item.name}</strong></td>
              <td><strong>{item.stockQuantity ?? '—'} {item.stockUnit ?? ''}</strong><small><span className={`accounting-stock-status ${state}`}>{stateLabel}</span></small>{item.todayCount && <small>Compté aujourd’hui à {new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(item.todayCount.createdAt))} · {item.todayCount.countedBy}</small>}</td>
              <td><input className="accounting-cell-input" type="number" min="0" step="0.01" placeholder="Quantité" value={draft.quantity} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, quantity: event.target.value } }))} /></td>
              <td><input className="accounting-cell-input accounting-cell-input-sm" value={draft.unit} maxLength={30} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, unit: event.target.value } }))} /></td>
              <td><input className="accounting-cell-input accounting-cell-input-sm" type="number" min="0" step="0.01" placeholder="—" value={draft.alertAt} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, alertAt: event.target.value } }))} /></td>
              <td><input className="accounting-cell-input" value={draft.note} maxLength={500} placeholder="Facultatif" onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, note: event.target.value } }))} /></td>
              <td><button type="button" className="accounting-btn accounting-btn-primary" disabled={busy} onClick={() => saveStockCount(item)}>Enregistrer</button></td>
            </tr>;
          })}</tbody></table></div>
        </section>;
      }) : <p className="accounting-empty">Aucun produit n’est configuré pour le suivi de stock. Ajoutez des produits dans « Carte & produits ».</p>}
      {inventoryItems.length > 0 && visibleInventoryCount === 0 && <p className="accounting-empty">Aucun produit ne correspond à « {productSearch} ».</p>}
    </section>
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>MOUVEMENTS</p><h2>Dépôt ventes : entrées directes, pertes et consommation interne</h2></div></div>
      <p className="accounting-inventory-caption">Les achats fournisseurs se saisissent dans <a href="/comptabilite/bar-restaurant">Dépôts &amp; transferts</a> : entrée au dépôt principal, puis transfert vers le dépôt ventes. Les ventes débitent le dépôt ventes dès leur enregistrement en caisse.</p>
      <form className="accounting-form-grid" onSubmit={saveStockMovement}>
        <label className="accounting-field"><span>Produit</span><select required value={movementItem?.id ?? ''} onChange={(event) => { const item = inventoryItems.find((candidate) => candidate.id === event.target.value); setMovementForm((current) => ({ ...current, menuItemId: event.target.value, type: item?.stockQuantity === null ? 'SUPPLY' : current.type })); }}><option value="" disabled>Choisir un produit</option>{inventoryItems.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.stockQuantity ?? 'Stock initial à définir'} {item.stockUnit ?? ''}</option>)}</select></label>
        <label className="accounting-field"><span>Type de mouvement</span><select value={movementForm.type} onChange={(event) => setMovementForm((current) => ({ ...current, type: event.target.value as StockMovementType }))}><option value="SUPPLY">Entrée directe au dépôt ventes</option><option value="LOSS" disabled={movementItem?.stockQuantity === null}>Perte / produit endommagé</option><option value="INTERNAL_USE" disabled={movementItem?.stockQuantity === null}>Consommation interne</option></select></label>
        <label className="accounting-field"><span>Quantité {movementItem?.stockUnit ? `(${movementItem.stockUnit})` : ''}</span><input type="number" min="0.01" step="0.01" required value={movementForm.quantity} onChange={(event) => setMovementForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
        <label className="accounting-field"><span>Motif ou note</span><input maxLength={500} value={movementForm.note} onChange={(event) => setMovementForm((current) => ({ ...current, note: event.target.value }))} placeholder="Facultatif" /></label>
        <div className="accounting-form-actions"><button className="accounting-btn accounting-btn-primary" type="submit" disabled={busy || !inventoryItems.length}>Enregistrer le mouvement</button>{movementItem && <small className="accounting-field-hint">Stock actuel : <strong>{movementItem.stockQuantity ?? 'Non défini'} {movementItem.stockUnit ?? ''}</strong></small>}</div>
      </form>
      {movementItem?.stockQuantity === null && <p className="accounting-note">Stock initial non défini : vous pouvez enregistrer un premier approvisionnement. Pour une perte ou une consommation interne, comptez d’abord le stock.</p>}
    </section>
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>HISTORIQUE</p><h2>Mouvements de stock récents</h2></div></div>
      {movements.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Date</th><th>Produit</th><th>Mouvement</th><th>Quantité</th><th>Stock avant → après</th><th>Enregistré par</th><th>Note</th></tr></thead><tbody>{movements.slice(0, 40).map((movement) => <tr key={movement.id}><td>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(movement.createdAt))}</td><td><strong>{movement.menuItem.name}</strong></td><td>{stockMovementLabels[movement.type]}</td><td>{movement.quantity} {movement.menuItem.stockUnit ?? ''}</td><td>{movement.previousQuantity ?? '—'} → {movement.resultingQuantity ?? '—'} {movement.menuItem.stockUnit ?? ''}</td><td>{movement.createdByName}</td><td>{movement.note ?? '—'}</td></tr>)}</tbody></table></div> : <p className="accounting-empty">Aucun mouvement enregistré.</p>}
    </section>
  </>;
}
