'use client';

import { ChangeEvent, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';

type ImportFormat = 'auto' | 'xlsx' | 'csv' | 'sage';
type StockDepot = 'MAIN' | 'SALES';
type PreviewRow = { line: number; code: string | null; name: string; category: string; categoryLabel: string | null; price: number | null; purchasePrice: number | null; unit: string | null; quantity: number | null; errors: string[]; action: 'CREATE' | 'UPDATE' | 'REACTIVATE' | 'ERROR'; matchedName: string | null; stockApplied: boolean; stockSkippedReason: string | null };
type Summary = { total: number; create: number; update: number; reactivate: number; errors: number; stock: number };
type Preview = { format: Exclude<ImportFormat, 'auto'>; headerDetected: boolean; unknownHeaders: string[]; stockDepot: StockDepot; summary: Summary; rows: PreviewRow[] };

const categoryLabels: Record<string, string> = { FOOD: 'Plats', DRINK: 'Boissons', BREAKFAST: 'Petit-déjeuner', SOFT_DRINK: 'Boissons gazeuses', JUICE: 'Jus', WATER: 'Eaux', BEER: 'Bières', WINE: 'Vins', WHISKY: 'Whiskys', SPIRIT: 'Spiritueux', COCKTAIL: 'Cocktails', STARTER: 'Entrées', DESSERT: 'Desserts', OTHER: 'Autres produits' };
const formatLabels: Record<Exclude<ImportFormat, 'auto'>, string> = { xlsx: 'Excel', csv: 'CSV', sage: 'Sage Saari' };
const actionLabels: Record<PreviewRow['action'], string> = { CREATE: 'Nouveau', UPDATE: 'Mise à jour', REACTIVATE: 'Réactivé', ERROR: 'Ignoré' };
const MAX_BYTES = 5 * 1024 * 1024;
const money = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(value);

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function downloadTemplate() {
  const lines = [
    'Référence;Désignation;Catégorie;Prix d’achat;Prix de vente;Unité;Quantité',
    'BIE-PRIMUS-65;Primus 65 cl;Bières;650;1000;bouteille(s);48',
    'EAU-MIN-150;Eau minérale 1,5 L;Eaux;400;1000;bouteille(s);24',
    'PLT-POULET-BR;Poulet braisé;Plats;;6000;;',
  ];
  const blob = new Blob([`﻿${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'modele-carte-produits-bliss.csv'; link.click();
  URL.revokeObjectURL(url);
}

export default function RestaurantCatalogImport({ onImported }: { onImported: () => void | Promise<void> }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<ImportFormat>('auto');
  const [stockDepot, setStockDepot] = useState<StockDepot>('MAIN');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function send(mode: 'preview' | 'apply') {
    if (!file) { setError('Choisissez un fichier à importer.'); return; }
    if (file.size > MAX_BYTES) { setError('Fichier trop volumineux (5 Mo maximum).'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/restaurant/menu/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, contentBase64: toBase64(await file.arrayBuffer()), format, mode, stockDepot }),
      });
      const data = await response.json().catch(() => null) as ({ error?: string } & Partial<Preview> & { reference?: string }) | null;
      if (!response.ok || !data) throw new Error(data?.error ?? `L’import a échoué (HTTP ${response.status}).`);
      if (mode === 'preview') { setPreview(data as Preview); return; }
      const summary = data.summary!;
      setNotice(`Import ${data.reference} terminé : ${summary.create} produit(s) créé(s), ${summary.update + summary.reactivate} mis à jour, ${summary.stock} stock(s) initial(aux) enregistré(s)${summary.errors ? `, ${summary.errors} ligne(s) ignorée(s)` : ''}.`);
      setPreview(null); setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      await onImported();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Import impossible.');
    } finally {
      setBusy(false);
    }
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected); setPreview(null); setError(''); setNotice('');
    if (selected) {
      const extension = selected.name.toLowerCase().split('.').pop();
      setFormat(extension === 'xlsx' ? 'xlsx' : extension === 'csv' ? 'csv' : extension === 'txt' ? 'sage' : 'auto');
    }
  }

  const applicable = preview ? preview.summary.total - preview.summary.errors : 0;

  return <section className="accounting-panel">
    <div className="accounting-panel-title"><div><p>IMPORT DE CARTE PRODUITS</p><h2>Excel, CSV ou Sage Saari</h2></div><FileSpreadsheet size={18} /></div>
    <form className="accounting-form-grid" onSubmit={(event) => { event.preventDefault(); void send('preview'); }}>
      <label className="accounting-field accounting-field-wide"><span>Fichier (.xlsx, .csv, .txt)</span><input ref={inputRef} type="file" accept=".xlsx,.csv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={chooseFile} /></label>
      <label className="accounting-field"><span>Format</span><select value={format} onChange={(event) => { setFormat(event.target.value as ImportFormat); setPreview(null); }}><option value="auto">Détection automatique</option><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (; ou ,)</option><option value="sage">Sage Saari / Sage 100 (export articles)</option></select></label>
      <label className="accounting-field"><span>Quantités importées vers</span><select value={stockDepot} onChange={(event) => { setStockDepot(event.target.value as StockDepot); setPreview(null); }}><option value="MAIN">Dépôt principal</option><option value="SALES">Dépôt ventes Blisshotel</option></select></label>
      <div className="accounting-form-actions">
        <button className="accounting-btn accounting-btn-primary" type="submit" disabled={busy || !file}><Upload size={15} />Analyser le fichier</button>
        <button className="accounting-btn" type="button" onClick={downloadTemplate}><Download size={15} />Modèle CSV</button>
      </div>
    </form>
    <p className="accounting-note">Colonnes reconnues : Référence, Désignation, Catégorie ou Famille, Prix d’achat, Prix de vente, Unité, Quantité. Pour Sage Saari : champs AR_Ref, AR_Design, FA_CodeFamille, AR_PrixAch, AR_PrixVen ; sans ligne d’en-tête, l’ordre attendu est Référence, Désignation, Famille, Prix d’achat, Prix de vente, Unité, Quantité. Un produit existant est mis à jour s’il a la même référence ou la même désignation. Une quantité ne sert de stock initial que si le stock du dépôt choisi n’est pas encore défini.</p>
    {error && <div className="accounting-error" role="alert">{error}</div>}
    {notice && <p className="accounting-note" role="status">{notice}</p>}
    {preview && <>
      <div className="accounting-inventory-summary">
        <div><span>Lignes lues ({formatLabels[preview.format]})</span><strong>{preview.summary.total}</strong></div>
        <div><span>Nouveaux produits</span><strong>{preview.summary.create}</strong></div>
        <div><span>Mises à jour</span><strong>{preview.summary.update + preview.summary.reactivate}</strong></div>
        <div className={preview.summary.errors ? 'has-alert' : ''}><span>Lignes ignorées</span><strong>{preview.summary.errors}</strong></div>
      </div>
      {!preview.headerDetected && <p className="accounting-note">Aucune ligne d’en-tête reconnue : colonnes lues dans l’ordre standard Sage Saari. Vérifiez l’aperçu.</p>}
      {preview.unknownHeaders.length > 0 && <p className="accounting-note">Colonnes ignorées : {preview.unknownHeaders.join(', ')}.</p>}
      <div className="accounting-table-wrap"><table><thead><tr><th>Ligne</th><th>Produit</th><th>Catégorie</th><th>Prix d’achat</th><th>Prix de vente</th><th>Stock initial</th><th>Résultat</th></tr></thead><tbody>{preview.rows.slice(0, 300).map((row) => <tr key={row.line} className={row.action === 'ERROR' ? 'is-inactive' : ''}>
        <td>{row.line}</td>
        <td><strong>{row.name || '—'}</strong><small>{row.code ?? 'Référence générée'}{row.matchedName && row.matchedName !== row.name ? ` · remplace « ${row.matchedName} »` : ''}</small></td>
        <td>{categoryLabels[row.category] ?? row.category}{row.categoryLabel && <small>{row.categoryLabel}</small>}</td>
        <td>{money(row.purchasePrice)}</td>
        <td>{money(row.price)}</td>
        <td>{row.quantity === null ? '—' : <>{row.quantity} {row.unit ?? ''}{row.stockSkippedReason && <small>{row.stockSkippedReason}</small>}</>}</td>
        <td><span className={`accounting-stock-status ${row.action === 'ERROR' ? 'is-empty' : row.action === 'CREATE' ? 'is-available' : 'is-uncounted'}`}>{actionLabels[row.action]}</span>{row.errors.length > 0 && <small>{row.errors.join(' · ')}</small>}</td>
      </tr>)}</tbody></table></div>
      {preview.rows.length > 300 && <p className="accounting-note">Aperçu limité aux 300 premières lignes ; les {preview.rows.length} lignes seront traitées.</p>}
      <div className="accounting-form-actions">
        <button className="accounting-btn accounting-btn-primary" type="button" disabled={busy || applicable === 0} onClick={() => void send('apply')}><Upload size={15} />Importer {applicable} produit(s)</button>
        <button className="accounting-btn" type="button" disabled={busy} onClick={() => setPreview(null)}>Annuler</button>
      </div>
    </>}
  </section>;
}
