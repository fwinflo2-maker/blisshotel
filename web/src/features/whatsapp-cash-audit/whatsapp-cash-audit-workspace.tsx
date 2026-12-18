'use client';

import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { FileUp, Printer, ShieldAlert } from 'lucide-react';
import AuditReportView from './audit-report-view';
import type { AuditInput } from './derived.ts';
import s from './whatsapp-cash-audit.module.css';

const MAX_BYTES = 5 * 1024 * 1024;
const dateLong = (iso: string) => (iso ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)) : '—');

function PrintDialog({ data, close }: { data: AuditInput; close: () => void }) {
  useEffect(() => {
    document.body.dataset.printCashAudit = 'true';
    return () => { delete document.body.dataset.printCashAudit; };
  }, []);
  const generatedAt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  return createPortal(
    <div className={s.overlay} data-cash-audit-print-root>
      <section className={s.dialog} role="dialog" aria-modal="true" aria-labelledby="cash-audit-print-title">
        <div className={s.dialogBar}>
          <button type="button" className={s.button} onClick={close}>Fermer</button>
          <p>Dans la boîte d’impression, choisissez « Enregistrer au format PDF ».</p>
          <button type="button" className={`${s.button} ${s.primary}`} onClick={() => window.print()}><Printer size={14} /> Générer le PDF</button>
        </div>
        <article className={s.document}>
          <header className={s.docHeader}>
            <div><b id="cash-audit-print-title">BLISS HÔTEL · Audit de caisse WhatsApp</b><small>Confidentiel — direction</small></div>
            <span>Période : {dateLong(data.period.from)} – {dateLong(data.period.to)}<br />Édité le {generatedAt}</span>
          </header>
          <AuditReportView data={data} mode="print" />
        </article>
      </section>
    </div>,
    document.body,
  );
}

export default function WhatsAppCashAuditWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<AuditInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [printing, setPrinting] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = useCallback((next: File | null) => {
    setError('');
    setData(null);
    if (!next) { setFile(null); return; }
    const name = next.name.toLowerCase();
    if (!name.endsWith('.txt') && !name.endsWith('.zip')) { setFile(null); setError('Déposez l’export WhatsApp au format .txt ou .zip.'); return; }
    if (next.size > MAX_BYTES) { setFile(null); setError('Le fichier dépasse 5 Mo.'); return; }
    setFile(next);
  }, []);

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setOver(false);
    pick(event.dataTransfer.files?.[0] ?? null);
  };

  async function analyze() {
    if (!file) return;
    setBusy(true); setError(''); setData(null);
    try {
      const body = new FormData();
      body.set('file', file);
      const response = await fetch('/api/cash-audit/whatsapp', { method: 'POST', body });
      const payload = await response.json().catch(() => null) as (AuditInput & { error?: string }) | null;
      if (!response.ok || !payload) throw new Error(payload?.error ?? `Analyse impossible (HTTP ${response.status}).`);
      setData(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Analyse impossible.');
    } finally {
      setBusy(false);
    }
  }

  return <div className={s.root}>
    <section className={s.panel}>
      <p className={s.eyebrow}>0 · Dépôt du fichier</p>
      <h2>Audit de caisse WhatsApp</h2>
      <p className={s.intro}>Déposez l’export du groupe de caisse (fichier .txt, ou .zip exporté par WhatsApp, 5 Mo maximum). Le fichier est analysé puis oublié : rien n’est conservé.</p>
      <label className={`${s.drop} ${over ? s.over : ''}`} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
        <FileUp size={22} />
        <strong>{file ? file.name : 'Glissez le fichier ici ou cliquez pour le choisir'}</strong>
        <small>{file ? `${(file.size / 1024).toFixed(0)} Ko` : 'Export WhatsApp « Discussion WhatsApp avec … »'}</small>
        <input ref={input} type="file" accept=".txt,.zip,text/plain,application/zip" hidden onChange={(event) => pick(event.target.files?.[0] ?? null)} />
      </label>
      <div className={s.actions}>
        <button type="button" className={`${s.button} ${s.primary}`} disabled={!file || busy} onClick={() => void analyze()}>{busy ? 'Analyse en cours…' : 'Analyser le rapport'}</button>
        {data && <button type="button" className={s.button} onClick={() => setPrinting(true)}><Printer size={13} /> Exporter en PDF</button>}
      </div>
      {error && <p className={s.alert} role="alert" style={{ marginTop: 12 }}><ShieldAlert size={14} style={{ verticalAlign: '-2px' }} /> {error}</p>}
    </section>
    {data && <AuditReportView data={data} mode="screen" />}
    {printing && data && <PrintDialog data={data} close={() => setPrinting(false)} />}
  </div>;
}
