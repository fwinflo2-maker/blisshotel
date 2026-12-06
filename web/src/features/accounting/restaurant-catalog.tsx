'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import RestaurantCatalogImport from './restaurant-catalog-import';

type MenuCategory = 'FOOD' | 'DRINK' | 'BREAKFAST' | 'SOFT_DRINK' | 'JUICE' | 'WATER' | 'BEER' | 'WINE' | 'WHISKY' | 'SPIRIT' | 'COCKTAIL' | 'STARTER' | 'DESSERT' | 'OTHER';
type MenuItem = { id: string; code: string | null; name: string; description: string | null; category: MenuCategory; billingUnit: 'ITEM' | 'ROOM_NIGHT'; price: string; purchasePrice?: string | null; active: boolean };

const categoryLabels: Record<MenuCategory, string> = { FOOD: 'Plats', DRINK: 'Boissons', BREAKFAST: 'Petit-déjeuner', SOFT_DRINK: 'Boissons gazeuses', JUICE: 'Jus', WATER: 'Eaux', BEER: 'Bières', WINE: 'Vins', WHISKY: 'Whiskys', SPIRIT: 'Spiritueux', COCKTAIL: 'Cocktails', STARTER: 'Entrées', DESSERT: 'Desserts', OTHER: 'Autres produits' };
const preparedProductCategories: MenuCategory[] = ['FOOD', 'STARTER', 'DESSERT', 'BREAKFAST', 'COCKTAIL'];
const hasDirectPurchasePrice = (category: MenuCategory) => !preparedProductCategories.includes(category);

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json().catch(() => null) as ({ error?: string } & T) | null;
  if (!response.ok) throw new Error(data?.error ?? `La requête a échoué (HTTP ${response.status}).`);
  if (!data) throw new Error('Réponse vide du serveur.');
  return data;
}

const money = (value: string | number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(Number(value));

export default function RestaurantCatalogManager() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [priceEditingId, setPriceEditingId] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, { price: string; purchasePrice: string }>>({});
  const [form, setForm] = useState({ name: '', description: '', category: 'FOOD' as MenuCategory, billingUnit: 'ITEM' as MenuItem['billingUnit'], price: '', purchasePrice: '' });

  const load = useCallback(async () => {
    try {
      const result = await api<{ items: MenuItem[] }>('/api/restaurant/menu');
      setItems(result.items);
      setPriceDrafts((current) => Object.fromEntries(result.items.map((item) => [item.id, current[item.id] ?? { price: item.price, purchasePrice: item.purchasePrice ?? '' }])));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chargement de la carte impossible.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(success); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Opération impossible.'); }
    finally { setBusy(false); }
  }

  function saveMenuItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await api('/api/restaurant/menu', { method: 'POST', body: JSON.stringify({ ...form, purchasePrice: hasDirectPurchasePrice(form.category) && form.purchasePrice !== '' ? Number(form.purchasePrice) : undefined }) });
      setForm({ name: '', description: '', category: 'FOOD', billingUnit: 'ITEM', price: '', purchasePrice: '' });
    }, 'Produit ajouté à la carte.');
  }

  function savePrices(item: MenuItem) {
    const draft = priceDrafts[item.id];
    if (!draft || !Number.isFinite(Number(draft.price)) || Number(draft.price) < 0 || (hasDirectPurchasePrice(item.category) && draft.purchasePrice !== '' && (!Number.isFinite(Number(draft.purchasePrice)) || Number(draft.purchasePrice) < 0))) {
      setError('Vérifiez le prix de vente et le prix d’achat.'); return;
    }
    void run(async () => {
      await api(`/api/restaurant/menu/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ price: Number(draft.price), ...(hasDirectPurchasePrice(item.category) ? { purchasePrice: draft.purchasePrice === '' ? null : Number(draft.purchasePrice) } : {}) }) });
      setPriceEditingId(null);
    }, `Prix mis à jour pour ${item.name}.`);
  }

  function toggleMenuItem(item: MenuItem) {
    void run(async () => {
      await api(`/api/restaurant/menu/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ active: !item.active }) });
    }, item.active ? `« ${item.name} » masqué de la carte.` : `« ${item.name} » remis en vente.`);
  }

  function deleteMenuItem(item: MenuItem) {
    if (!window.confirm(`Supprimer « ${item.name} » de la carte ? Il ne sera plus proposé à la commande. Les ventes et inventaires déjà enregistrés seront conservés.`)) return;
    void run(async () => {
      await api(`/api/restaurant/menu/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    }, `« ${item.name} » a été supprimé de la carte.`);
  }

  return <>
    {error && <div className="accounting-error" role="alert">{error}</div>}
    {notice && <p className="accounting-note" role="status">{notice}</p>}
    <RestaurantCatalogImport onImported={load} />
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>NOUVEAU PRODUIT</p><h2>Ajouter à la carte</h2></div><Plus size={18} /></div>
      <form className="accounting-form-grid" onSubmit={saveMenuItem}>
        <label className="accounting-field"><span>Nom du produit</span><input value={form.name} maxLength={160} required onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></label>
        <label className="accounting-field"><span>Catégorie</span><select value={form.category} onChange={(event) => { const category = event.target.value as MenuCategory; setForm((current) => ({ ...current, category, purchasePrice: hasDirectPurchasePrice(category) ? current.purchasePrice : '' })); }}>{Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {hasDirectPurchasePrice(form.category) && <label className="accounting-field"><span>Prix d’achat (FCFA)</span><input type="number" min="0" step="50" value={form.purchasePrice} onChange={(event) => setForm((current) => ({ ...current, purchasePrice: event.target.value }))} /></label>}
        <label className="accounting-field"><span>Prix de vente (FCFA)</span><input type="number" min="0" step="50" required value={form.price} onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))} /></label>
        <label className="accounting-field"><span>Tarification</span><select value={form.billingUnit} onChange={(event) => setForm((current) => ({ ...current, billingUnit: event.target.value as MenuItem['billingUnit'] }))}><option value="ITEM">Par unité</option><option value="ROOM_NIGHT">Par chambre et par nuit</option></select></label>
        <label className="accounting-field accounting-field-wide"><span>Description</span><input value={form.description} maxLength={500} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></label>
        <div className="accounting-form-actions"><button className="accounting-btn accounting-btn-primary" type="submit" disabled={busy}><Plus size={15} />Ajouter à la carte</button></div>
      </form>
    </section>
    <section className="accounting-panel">
      <div className="accounting-panel-title"><div><p>PRODUITS DE LA CARTE</p><h2>{items.length} produit(s)</h2></div></div>
      {items.length ? <div className="accounting-table-wrap"><table><thead><tr><th>Produit</th><th>Catégorie</th><th>Référence</th><th>Prix de vente</th><th>Prix d’achat</th><th>Statut</th><th>Actions</th></tr></thead><tbody>{items.map((item) => {
        const draft = priceDrafts[item.id] ?? { price: item.price, purchasePrice: item.purchasePrice ?? '' };
        const editing = priceEditingId === item.id;
        return <tr key={item.id} className={item.active ? '' : 'is-inactive'}>
          <td><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}{item.billingUnit === 'ROOM_NIGHT' && <small>Forfait par chambre et par nuit</small>}</td>
          <td>{categoryLabels[item.category]}</td>
          <td>{item.code ?? '—'}</td>
          <td>{editing ? <span className="accounting-inline-edit"><input type="number" min="0" step="50" value={draft.price} onChange={(event) => setPriceDrafts((current) => ({ ...current, [item.id]: { ...draft, price: event.target.value } }))} />{hasDirectPurchasePrice(item.category) && <input type="number" min="0" step="50" placeholder="Coût d’achat" value={draft.purchasePrice} onChange={(event) => setPriceDrafts((current) => ({ ...current, [item.id]: { ...draft, purchasePrice: event.target.value } }))} />}<button type="button" className="accounting-btn accounting-btn-primary" disabled={busy} onClick={() => savePrices(item)}>Enregistrer</button><button type="button" className="accounting-btn" onClick={() => setPriceEditingId(null)}>Annuler</button></span> : <strong>{money(item.price)}{item.billingUnit === 'ROOM_NIGHT' ? ' / nuit' : ''}</strong>}</td>
          <td>{hasDirectPurchasePrice(item.category) ? (item.purchasePrice ? money(item.purchasePrice) : '—') : '—'}</td>
          <td><span className={`accounting-stock-status ${item.active ? 'is-available' : 'is-uncounted'}`}>{item.active ? 'En vente' : 'Masqué'}</span></td>
          <td><span className="accounting-row-actions">
            {!editing && <button type="button" className="accounting-btn" disabled={busy} onClick={() => { setPriceDrafts((current) => ({ ...current, [item.id]: { price: item.price, purchasePrice: item.purchasePrice ?? '' } })); setPriceEditingId(item.id); }}><Pencil size={13} />Modifier</button>}
            <button type="button" className="accounting-btn" disabled={busy} onClick={() => toggleMenuItem(item)}>{item.active ? 'Masquer' : 'Remettre en vente'}</button>
            <button type="button" className="accounting-btn accounting-btn-danger" disabled={busy} onClick={() => deleteMenuItem(item)}><Trash2 size={13} />Supprimer</button>
          </span></td>
        </tr>;
      })}</tbody></table></div> : <p className="accounting-empty">La carte est vide. Ajoutez le premier produit ci-dessus.</p>}
    </section>
  </>;
}
