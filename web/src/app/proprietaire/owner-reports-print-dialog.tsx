'use client';

import { useEffect } from 'react';
import { Printer } from 'lucide-react';
import styles from './owner-reports-print-dialog.module.css';

type CommissionEntry = { id: string; receptionist: string; beneficiaryName: string; phone: string | null; reservation: string; amount: string; createdAt: string };
type BonusEntry = { id: string; name: string; earned: string; paid: string; balance: string; count: number };

function money(amount: string | number, currency: string) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(amount) || 0);
}

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: timezone }).format(new Date(value));
}

function formatDate(value: string, timezone: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: timezone }).format(new Date(`${value}T12:00:00Z`));
}

export default function OwnerReportsPrintDialog({
  kind,
  hotel,
  period,
  commissions,
  bonuses,
  close,
}: {
  kind: 'commissions' | 'bonuses';
  hotel: { name: string; currency: string; timezone: string };
  period: { from: string; to: string };
  commissions: CommissionEntry[];
  bonuses: BonusEntry[];
  close: () => void;
}) {
  useEffect(() => {
    document.body.dataset.printOwnerReport = 'true';
    return () => { delete document.body.dataset.printOwnerReport; };
  }, []);

  const isCommissions = kind === 'commissions';
  const title = isCommissions ? 'Liste des commissions versées' : 'Liste des bonus de réception';
  const subtitle = isCommissions ? 'Détail des bénéficiaires et de leurs coordonnées' : 'Bonus logement acquis, versé et restant à payer par réceptionniste';
  const generatedAt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: hotel.timezone }).format(new Date());
  const rows = isCommissions ? commissions : [];
  const totalCommissions = commissions.reduce((sum, entry) => sum + Number(entry.amount), 0);
  const totalEarned = bonuses.reduce((sum, entry) => sum + Number(entry.earned), 0);
  const totalPaid = bonuses.reduce((sum, entry) => sum + Number(entry.paid), 0);
  const totalBalance = bonuses.reduce((sum, entry) => sum + Number(entry.balance), 0);

  return <div className={styles.backdrop}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="owner-report-title">
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={close}>Fermer</button>
        <p>Dans la boîte d’impression, choisissez « Enregistrer au format PDF ».</p>
        <button type="button" className={styles.primary} onClick={() => window.print()}><Printer size={15} />Générer le PDF</button>
      </div>
      <article className={styles.document} data-owner-report-print>
        <header className={styles.header}>
          <div className={styles.brand}>
            <img className={styles.brandLogo} src="/logo.png" alt="Logo Bliss Hôtel" onError={(event) => { event.currentTarget.hidden = true; }} />
            <div><span>{hotel.name || 'BLISS HÔTEL'}</span><small>{title.toUpperCase()}</small></div>
          </div>
          <div className={styles.reference}><span>Période</span><strong>{formatDate(period.from, hotel.timezone)} – {formatDate(period.to, hotel.timezone)}</strong><small>Édité le {generatedAt}</small></div>
        </header>

        <section className={styles.title}>
          <div><p>{subtitle}</p><h1 id="owner-report-title">{title}</h1></div>
          <span className={styles.badge}>{isCommissions ? `${rows.length} versement(s)` : `${bonuses.length} réceptionniste(s)`}</span>
        </section>

        {isCommissions ? (rows.length ? <table className={styles.table}>
          <thead><tr><th>Date</th><th>Réceptionniste</th><th>Bénéficiaire</th><th>Téléphone</th><th>Réservation</th><th>Montant</th></tr></thead>
          <tbody>
            {rows.map((entry) => <tr key={entry.id}><td>{formatDateTime(entry.createdAt, hotel.timezone)}</td><td>{entry.receptionist}</td><td>{entry.beneficiaryName}</td><td>{entry.phone ?? '—'}</td><td>{entry.reservation}</td><td><strong>{money(entry.amount, hotel.currency)}</strong></td></tr>)}
            <tr className={styles.total}><td colSpan={5}>Total des commissions versées</td><td><strong>{money(totalCommissions, hotel.currency)}</strong></td></tr>
          </tbody>
        </table> : <p className={styles.empty}>Aucun versement de commission sur cette période.</p>)
        : (bonuses.length ? <table className={styles.table}>
          <thead><tr><th>Réceptionniste</th><th>Séjours</th><th>Bonus logement acquis</th><th>Bonus versé</th><th>Solde restant</th></tr></thead>
          <tbody>
            {bonuses.map((entry) => <tr key={entry.id}><td>{entry.name}</td><td>{entry.count}</td><td>{money(entry.earned, hotel.currency)}</td><td>{money(entry.paid, hotel.currency)}</td><td><strong>{money(entry.balance, hotel.currency)}</strong></td></tr>)}
            <tr className={styles.total}><td colSpan={2}>Totaux</td><td><strong>{money(totalEarned, hotel.currency)}</strong></td><td><strong>{money(totalPaid, hotel.currency)}</strong></td><td><strong>{money(totalBalance, hotel.currency)}</strong></td></tr>
          </tbody>
        </table> : <p className={styles.empty}>Aucun bonus de réception sur cette période.</p>)}

        <footer className={styles.footer}>
          <p>{isCommissions
            ? 'Les commissions sont déduites de la caisse lors du versement et ne sont pas ajoutées aux factures des clients.'
            : 'Le bonus logement dépend du tarif de nuitée final enregistré pour chaque réservation. Le solde restant est la part acquise non encore versée.'}</p>
          <div className={styles.signatures}><span>Établi par</span><span>Visa direction</span></div>
        </footer>
      </article>
    </section>
  </div>;
}
