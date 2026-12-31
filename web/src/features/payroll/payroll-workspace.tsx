'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, FileText, Pencil, Plus, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { DashboardThemeToggle, useDashboardTheme } from '@/components/dashboard-theme';
import { compact, fcfa, monthLabel, monthShort, shiftMonth } from './domain';
import { printPayslips } from './payslip';
import { hotelPositions, type Employee, type Entry, type PayrollData } from './types';
import styles from './payroll.module.css';

type Panel = { kind: 'salary'; employeeId: string; month: string } | { kind: 'employee'; employeeId: string | null } | { kind: 'month'; month: string } | null;
type Send = (body: Record<string, unknown>, done: string) => Promise<boolean>;

const restOf = (entry: Entry) => Math.max(0, Number(entry.amount) - Number(entry.paid));
function statusOf(entry: Entry | undefined) {
  if (!entry || Number(entry.amount) === 0) return { key: 'empty', label: 'Aucun salaire' };
  if (restOf(entry) === 0) return { key: 'paid', label: 'Payé' };
  if (!entry.validatedAt) return { key: 'pending', label: 'À valider' };
  return Number(entry.paid) > 0 ? { key: 'partial', label: 'Partiel' } : { key: 'due', label: 'Validé, à payer' };
}
const initials = (name: string) => name.replace(/^(Mde|Mlle|Mr|Mme|M\.)\s+/i, '').split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

export default function PayrollWorkspace({ backHref }: { backHref: string }) {
  const { theme, toggleTheme } = useDashboardTheme();
  const [end, setEnd] = useState('');
  const [data, setData] = useState<PayrollData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/payroll${end ? `?end=${end}` : ''}`, { cache: 'no-store' });
      const result = await response.json().catch(() => null) as (PayrollData & { error?: string }) | null;
      if (!response.ok || !result) throw new Error(result?.error ?? 'Chargement impossible.');
      setData(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Chargement impossible.'); }
  }, [end]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  // Le mois le plus récent est à droite : on l'affiche d'emblée.
  const lastMonth = data?.months[data.months.length - 1];
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; }, [lastMonth]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setPanel(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);

  const request = useCallback(async (url: string, body: unknown) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : 'Enregistrement impossible.');
      await load();
      return result ?? {};
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Enregistrement impossible.'); return null; }
    finally { setBusy(false); }
  }, [load]);
  const send: Send = async (body, done) => {
    const ok = await request('/api/payroll', body) !== null;
    if (ok) setNotice(done);
    return ok;
  };

  async function importFile(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    const result = await request('/api/payroll/import', { fileName: file.name, contentBase64: btoa(binary) });
    if (result) setNotice(`Import terminé : ${result.employees} employé(s), ${result.salaries} salaire(s), ${result.advances} avance(s), ${result.skipped} mois déjà saisi(s) ignoré(s).`);
  }

  const employees = data?.employees.filter((employee) => employee.active || employee.entries.length || Number(employee.debt) > 0) ?? [];
  const current = data?.today.slice(0, 7) ?? '';
  const paidThisMonth = data?.totals.find((row) => row.month === current);
  const peak = Math.max(1, ...(data?.totals.flatMap((row) => [Number(row.revenue), Number(row.salaries)]) ?? [1]));
  const selected = panel && 'employeeId' in panel && panel.employeeId ? data?.employees.find((employee) => employee.id === panel.employeeId) : undefined;

  return <main className={styles.shell} data-theme={theme}>
    <header className={styles.top}>
      <Link href={backHref} className={styles.back}><ArrowLeft size={16} />Tableau de bord</Link>
      <div className={styles.title}><p>BLISS HÔTEL</p><h1>Salaires</h1></div>
      <div className={styles.actions}>
        <DashboardThemeToggle theme={theme} onToggle={toggleTheme} />
        {data?.can.manage && <>
          <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file); }} />
          <button className={styles.ghost} disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15} />Importer l’Excel</button>
          <button className={styles.primary} onClick={() => setPanel({ kind: 'employee', employeeId: null })}><Plus size={15} />Employé</button>
        </>}
      </div>
    </header>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}

    <section className={styles.kpis} aria-label="Synthèse des salaires">
      <article className={styles.hero}><span>Dette salariale totale</span><strong>{data ? fcfa(data.debt) : '…'}</strong><small>Tous les mois confondus</small></article>
      <article><span>Versé ce mois-ci</span><strong>{data ? fcfa(paidThisMonth?.salaries ?? 0) : '…'}</strong><small>Déduit des recettes</small></article>
      <article><span>Recettes du mois après salaires</span><strong>{data ? fcfa(Number(paidThisMonth?.revenue ?? 0) - Number(paidThisMonth?.salaries ?? 0)) : '…'}</strong><small>Recettes encaissées : {fcfa(paidThisMonth?.revenue ?? 0)}</small></article>
      <article><span>En attente de validation</span><strong>{data?.pending ?? '…'}</strong><small>Aucun versement sans validation</small></article>
    </section>

    {data && <section className={styles.board}>
      <div className={styles.boardHead}>
        <h2>{monthLabel(data.months[0])} — {monthLabel(data.months[data.months.length - 1])}</h2>
        <div className={styles.legend}><span data-s="pending">À valider</span><span data-s="due">À payer</span><span data-s="partial">Partiel</span><span data-s="paid">Payé</span></div>
        <div className={styles.pager}>
          <button aria-label="Mois précédents" onClick={() => setEnd(shiftMonth(data.months[data.months.length - 1], -3))}><ChevronLeft size={16} /></button>
          <button onClick={() => setEnd('')}>Aujourd’hui</button>
          <button aria-label="Mois suivants" onClick={() => setEnd(shiftMonth(data.months[data.months.length - 1], 3))}><ChevronRight size={16} /></button>
        </div>
      </div>
      {!employees.length ? <p className={styles.blank}>Aucun employé pour l’instant. Importez votre classeur Excel ou ajoutez un employé.</p> : <div className={styles.scroll} ref={scroller}>
        <table className={styles.grid}>
          <thead><tr><th scope="col">Employé</th>{data.months.map((month) => <th scope="col" key={month} data-now={month === current}><button onClick={() => setPanel({ kind: 'month', month })} title={`Actions pour ${monthLabel(month)}`}>{monthShort(month)}<small>{month.slice(0, 4)}</small></button></th>)}<th scope="col">Dette</th></tr></thead>
          <tbody>{employees.map((employee) => <tr key={employee.id}>
            <th scope="row"><button className={styles.person} onClick={() => setPanel({ kind: 'employee', employeeId: employee.id })}><i>{initials(employee.name)}</i><span><b>{employee.name}</b><small>{employee.position ?? 'Poste à choisir'}</small></span></button></th>
            {data.months.map((month) => {
              const entry = employee.entries.find((item) => item.month === month);
              const status = statusOf(entry);
              const fill = entry && Number(entry.amount) > 0 ? Math.round(Number(entry.paid) / Number(entry.amount) * 100) : 0;
              return <td key={month}><button className={styles.cell} data-s={status.key} onClick={() => setPanel({ kind: 'salary', employeeId: employee.id, month })} aria-label={`${employee.name}, ${monthLabel(month)} : ${status.label}${entry ? `, ${fcfa(entry.amount)}` : ''}`}>
                <em style={{ height: `${fill}%` }} />
                <span>{status.key === 'empty' ? <Plus size={13} /> : compact(entry!.amount)}</span>
              </button></td>;
            })}
            <td className={styles.debt} data-zero={Number(employee.debt) === 0}>{Number(employee.debt) ? compact(employee.debt) : <Check size={14} />}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Recettes / salaires</th>{data.totals.map((row) => <td key={row.month} title={`Recettes ${fcfa(row.revenue)} · Salaires versés ${fcfa(row.salaries)}`}><div className={styles.bars}><i style={{ height: `${Math.max(0, Number(row.revenue)) / peak * 100}%` }} /><i style={{ height: `${Number(row.salaries) / peak * 100}%` }} /></div></td>)}<td /></tr></tfoot>
        </table>
      </div>}
    </section>}

    {data && panel && <div className={styles.overlay} onClick={(event) => { if (event.target === event.currentTarget) setPanel(null); }}>
      <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="Détail">
        <button className={styles.close} onClick={() => setPanel(null)} aria-label="Fermer"><X size={18} /></button>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {panel.kind === 'salary' && selected && <SalaryPanel key={`${selected.id}-${panel.month}-${selected.entries.find((item) => item.month === panel.month)?.amount ?? ''}`} data={data} employee={selected} month={panel.month} busy={busy} send={send} />}
        {panel.kind === 'employee' && <EmployeePanel key={selected?.id ?? 'new'} employee={selected} canManage={data.can.manage} busy={busy} send={send} close={() => setPanel(null)} />}
        {panel.kind === 'month' && <MonthPanel data={data} month={panel.month} busy={busy} send={send} />}
      </aside>
    </div>}
  </main>;
}

function SalaryPanel({ data, employee, month, busy, send }: { data: PayrollData; employee: Employee; month: string; busy: boolean; send: Send }) {
  const entry = employee.entries.find((item) => item.month === month);
  const status = statusOf(entry);
  const rest = entry ? restOf(entry) : 0;
  const ratio = entry && Number(entry.amount) > 0 ? Math.min(1, Number(entry.paid) / Number(entry.amount)) : 0;
  const [amount, setAmount] = useState(String(Number(entry?.amount ?? employee.monthlySalary ?? 0) || ''));
  const [note, setNote] = useState(entry?.note ?? '');
  const [advance, setAdvance] = useState('');
  const [paidOn, setPaidOn] = useState(data.today);
  const [method, setMethod] = useState(data.paymentMethods.find((item) => /cash|esp/i.test(item.name))?.id ?? data.paymentMethods[0]?.id ?? '');
  const [reason, setReason] = useState('');
  // Une clé par saisie : un double clic ne crée pas deux versements.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const changed = !entry || Number(amount) !== Number(entry.amount) || note !== (entry.note ?? '');

  async function pay(event: FormEvent) {
    event.preventDefault();
    if (!entry) return;
    if (await send({ action: 'pay', entryId: entry.id, amount: advance, paidOn, paymentMethodId: method, note: reason, idempotencyKey: key }, `${fcfa(advance)} versés à ${employee.name}.`)) {
      setAdvance(''); setReason(''); setKey(crypto.randomUUID());
    }
  }

  return <>
    <p className={styles.kicker}>{monthLabel(month)}</p>
    <h3>{employee.name}</h3>
    <p className={styles.sub}>{employee.position ?? 'Poste à choisir'}</p>

    <div className={styles.ringRow}>
      <svg viewBox="0 0 120 120" className={styles.ring} data-s={status.key} aria-hidden="true">
        <circle cx="60" cy="60" r="52" /><circle cx="60" cy="60" r="52" pathLength={100} strokeDasharray={`${ratio * 100} 100`} />
        <text x="60" y="66" textAnchor="middle">{Math.round(ratio * 100)}%</text>
      </svg>
      <dl><div><dt>Salaire</dt><dd>{fcfa(entry?.amount ?? 0)}</dd></div><div><dt>Versé</dt><dd>{fcfa(entry?.paid ?? 0)}</dd></div><div><dt>Reste</dt><dd>{fcfa(rest)}</dd></div></dl>
    </div>

    {entry?.validatedAt ? <div className={styles.stamp}><ShieldCheck size={18} /><span><b>Salaire validé</b><small>par {entry.validatedByName} le {new Date(entry.validatedAt).toLocaleDateString('fr-FR')}</small></span>{data.can.validate && !entry.payments.length && <button disabled={busy} onClick={() => void send({ action: 'unvalidate', entryId: entry.id }, 'Validation retirée.')}>Retirer</button>}</div>
      : entry && Number(entry.amount) > 0 && (data.can.validate ? <button className={styles.validate} disabled={busy || changed} onClick={() => void send({ action: 'validate', entryId: entry.id }, `Salaire de ${employee.name} validé.`)}><ShieldCheck size={17} />Valider ce salaire</button> : <p className={styles.waiting}>En attente de validation par le Propriétaire.</p>)}

    {data.can.manage && <form className={styles.block} onSubmit={(event) => { event.preventDefault(); void send({ action: 'setSalary', employeeId: employee.id, month, amount, note }, 'Salaire enregistré.'); }}>
      <h4>Salaire du mois</h4>
      <div className={styles.row}><label>Montant (FCFA)<input type="number" min="0" step="1" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label><label>Observation<input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></label></div>
      {changed && <button className={styles.ghost} disabled={busy}>Enregistrer le montant</button>}
      {changed && entry?.validatedAt && <small>Changer le montant annule la validation.</small>}
    </form>}

    {data.can.manage && entry?.validatedAt && rest > 0 && <form className={styles.block} onSubmit={pay}>
      <h4>Verser une avance ou le solde</h4>
      <div className={styles.chips}>{[0.25, 0.5].map((part) => <button type="button" key={part} onClick={() => setAdvance(String(Math.min(rest, Math.round(Number(entry.amount) * part))))}>{part * 100} %</button>)}<button type="button" onClick={() => setAdvance(String(rest))}>Tout le reste</button></div>
      <label>Montant libre (FCFA)<input type="number" min="1" max={rest} step="1" required value={advance} onChange={(event) => setAdvance(event.target.value)} /></label>
      <div className={styles.row}><label>Date<input type="date" required max={data.today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} /></label><label>Moyen<select required value={method} onChange={(event) => setMethod(event.target.value)}>{data.paymentMethods.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      <label>Motif (facultatif)<input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} /></label>
      <button className={styles.primary} disabled={busy || !advance}>Verser {advance ? fcfa(advance) : ''}</button>
    </form>}

    {entry && entry.payments.length > 0 && <div className={styles.block}>
      <h4>Versements</h4>
      <ol className={styles.timeline}>{entry.payments.map((payment) => <li key={payment.id}>
        <span><b>{fcfa(payment.amount)}</b><small>{new Date(`${payment.paidOn}T12:00:00`).toLocaleDateString('fr-FR')} · {payment.method ?? 'moyen non précisé'}{payment.note ? ` · ${payment.note}` : ''} · {payment.by}</small></span>
        {data.can.validate && <button aria-label="Supprimer ce versement" title="Supprimer ce versement" disabled={busy} onClick={() => { if (window.confirm(`Supprimer le versement de ${fcfa(payment.amount)} ?`)) void send({ action: 'deletePayment', paymentId: payment.id }, 'Versement supprimé.'); }}><Trash2 size={14} /></button>}
      </li>)}</ol>
    </div>}

    {entry && Number(entry.amount) > 0 && <button className={styles.slip} onClick={() => printPayslips([{ employee, entry }], data.today)}><FileText size={16} />Fiche de paie{entry.validatedAt ? '' : ' (provisoire)'}</button>}
  </>;
}

function EmployeePanel({ employee, canManage, busy, send, close }: { employee?: Employee; canManage: boolean; busy: boolean; send: Send; close: () => void }) {
  const [name, setName] = useState(employee?.name ?? '');
  const [position, setPosition] = useState(employee?.position ?? '');
  const [salary, setSalary] = useState(String(Number(employee?.monthlySalary ?? 0) || ''));
  const [active, setActive] = useState(employee?.active ?? true);
  const positions = position && !hotelPositions.includes(position) ? [position, ...hotelPositions] : hotelPositions;

  return <>
    <p className={styles.kicker}>{employee ? 'Fiche employé' : 'Nouvel employé'}</p>
    <h3>{employee?.name ?? 'Ajouter un employé'}</h3>
    {employee && <p className={styles.sub}>Dette cumulée : {fcfa(employee.debt)}</p>}
    <form className={styles.block} onSubmit={async (event) => {
      event.preventDefault();
      const fields = { name, position, monthlySalary: salary };
      if (await send(employee ? { action: 'updateEmployee', employeeId: employee.id, active, ...fields } : { action: 'createEmployee', ...fields }, 'Employé enregistré.')) close();
    }}>
      <label>Nom et prénom<input required minLength={2} maxLength={160} value={name} disabled={!canManage} onChange={(event) => setName(event.target.value)} /></label>
      <label>Poste<select required value={position} disabled={!canManage} onChange={(event) => setPosition(event.target.value)}><option value="" disabled>Choisir un poste</option>{positions.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Salaire mensuel habituel (FCFA)<input type="number" min="0" step="1" value={salary} disabled={!canManage} onChange={(event) => setSalary(event.target.value)} /></label>
      {employee && <label className={styles.check}><input type="checkbox" checked={active} disabled={!canManage} onChange={(event) => setActive(event.target.checked)} />Employé en poste</label>}
      {canManage && <button className={styles.primary} disabled={busy}><Pencil size={14} />Enregistrer</button>}
    </form>
  </>;
}

function MonthPanel({ data, month, busy, send }: { data: PayrollData; month: string; busy: boolean; send: Send }) {
  const rows = data.employees.flatMap((employee) => { const entry = employee.entries.find((item) => item.month === month); return entry && Number(entry.amount) > 0 ? [{ employee, entry }] : []; });
  const total = rows.reduce((sum, row) => sum + Number(row.entry.amount), 0);
  const rest = rows.reduce((sum, row) => sum + restOf(row.entry), 0);
  const waiting = rows.filter((row) => !row.entry.validatedAt);
  const missing = data.employees.filter((employee) => employee.active && Number(employee.monthlySalary) > 0 && !employee.entries.some((item) => item.month === month));

  return <>
    <p className={styles.kicker}>Paie du mois</p>
    <h3 className={styles.capital}>{monthLabel(month)}</h3>
    <p className={styles.sub}>{rows.length} salaire(s) · {fcfa(total)} · reste {fcfa(rest)}</p>
    <div className={styles.block}>
      {data.can.manage && missing.length > 0 && <button className={styles.ghost} disabled={busy} onClick={() => void send({ action: 'prepareMonth', month }, 'Mois préparé avec les salaires habituels.')}><Plus size={15} />Préparer {missing.length} salaire(s) habituel(s)</button>}
      {data.can.validate && waiting.length > 0 && <button className={styles.validate} disabled={busy} onClick={() => { if (window.confirm(`Valider ${waiting.length} salaire(s) de ${monthLabel(month)} pour ${fcfa(waiting.reduce((sum, row) => sum + Number(row.entry.amount), 0))} ?`)) void send({ action: 'validateMonth', month }, 'Salaires du mois validés.'); }}><ShieldCheck size={17} />Valider les {waiting.length} salaire(s)</button>}
      {rows.length > 0 && <button className={styles.slip} onClick={() => printPayslips(rows, data.today)}><FileText size={16} />Imprimer les {rows.length} fiches de paie</button>}
      {!rows.length && !missing.length && <p className={styles.sub}>Aucun salaire saisi pour ce mois.</p>}
    </div>
    {rows.length > 0 && <ul className={styles.list}>{rows.map(({ employee, entry }) => <li key={entry.id}><span>{employee.name}</span><b>{fcfa(entry.amount)}</b><small data-s={statusOf(entry).key}>{statusOf(entry).label}</small></li>)}</ul>}
  </>;
}
