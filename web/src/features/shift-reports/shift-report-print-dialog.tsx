'use client';

import { FormEvent, useEffect, useState } from 'react';
import styles from './shift-report-print-dialog.module.css';
import type { CashCorrection, ShiftReport } from './types';

function formatMoney(value: string, _currency: string) {
  void _currency;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF' }).format(Number(value));
}

function formatDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(new Date(value));
}

function formatDate(value: string, timezone: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: timezone })
    .format(new Date(`${value}T12:00:00Z`));
}

function shiftLabel(report: ShiftReport) {
  if (report.summary.department === 'BAR_RESTAURANT') return 'Service Bar-Restaurant · 08 h à 08 h le lendemain';
  return report.shiftType === 'DAY' ? 'Service de jour' : 'Service de nuit';
}

function statusLabel(value: string) {
  const labels: Record<string, string> = {
    AVAILABLE: 'Disponible',
    OCCUPIED: 'Occupée',
    DIRTY: 'À nettoyer',
    OUT_OF_SERVICE: 'Hors service',
    CLEAN: 'Propre',
    TO_CLEAN: 'À nettoyer',
    IN_PROGRESS: 'En cours',
    TO_INSPECT: 'À inspecter',
    PENDING: 'En attente',
    CONFIRMED: 'Confirmée',
    CHECKED_IN: 'En séjour',
    CHECKED_OUT: 'Clôturée',
  };
  return labels[value] ?? value;
}

export default function ShiftReportPrintDialog({
  report,
  hotel,
  close,
  allowCorrection = true,
}: {
  report: ShiftReport;
  hotel: { name: string; currency: string; timezone: string };
  close: () => void;
  /** Faux dans l'espace réception : la correction se fait depuis les espaces de direction. */
  allowCorrection?: boolean;
}) {
  useEffect(() => {
    document.body.dataset.printShiftReport = 'true';
    return () => { delete document.body.dataset.printShiftReport; };
  }, []);

  const [canCorrect, setCanCorrect] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [correctionError, setCorrectionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [corrected, setCorrected] = useState<{ countedAmount: string; variance: string; correction: CashCorrection } | null>(null);
  useEffect(() => {
    if (!allowCorrection) return;
    let active = true;
    fetch(`/api/shift-reports/${report.id}`)
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active) setCanCorrect(Boolean(data?.canCorrect)); })
      .catch(() => {});
    return () => { active = false; };
  }, [report.id, allowCorrection]);

  async function saveCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!window.confirm(`Remplacer le montant compté par ${amount} FCFA ? L’ancien montant restera dans l’historique.`)) return;
    setSaving(true);
    setCorrectionError('');
    try {
      const response = await fetch(`/api/shift-reports/${report.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ countedAmount: amount, reason }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setCorrectionError(data.error ?? 'La correction a échoué.'); return; }
      setCorrected(data);
      setCorrecting(false);
    } catch {
      setCorrectionError('Le service est temporairement indisponible.');
    } finally {
      setSaving(false);
    }
  }

  const summary = corrected
    ? { ...report.summary, cash: { ...report.summary.cash, countedAmount: corrected.countedAmount, variance: corrected.variance }, corrections: [...(report.summary.corrections ?? []), corrected.correction] }
    : report.summary;
  // Uniquement les dossiers du réceptionniste ; ceux des collègues sont dans la section XOP.
  const stayOperations = {
    checkIns: summary.stayOperations?.checkIns.filter((stay) => stay.ownReservation !== false) ?? [],
    checkOuts: summary.stayOperations?.checkOuts.filter((stay) => stay.ownReservation !== false) ?? [],
  };
  const generatedAt = formatDateTime(report.createdAt, hotel.timezone);
  return <div className={styles.backdrop} data-shift-report-dialog>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="shift-report-title">
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={close}>Fermer</button>
        <p>Dans la boîte d’impression, choisissez « Enregistrer au format PDF ».</p>
        {canCorrect && <button type="button" className={styles.secondary} aria-expanded={correcting} onClick={() => setCorrecting((open) => !open)}>Corriger le montant compté</button>}
        <button type="button" className={styles.primary} onClick={() => window.print()}>Générer le PDF</button>
      </div>
      {correcting && <form className={styles.actions} style={{ position: 'static', flexWrap: 'wrap' }} onSubmit={saveCorrection}>
        <label>Montant réellement compté (FCFA) <input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required autoFocus /></label>
        <label>Motif <input type="text" minLength={5} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} required /></label>
        <button type="submit" className={styles.primary} disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer la correction'}</button>
        {correctionError && <p role="alert">{correctionError}</p>}
      </form>}
      <article className={styles.document} data-shift-report-print>
        <header className={styles.header}>
          <div className={styles.brand}>
            <img className={styles.brandLogo} src="/logo.png" alt="Logo Bliss Hôtel" onError={(event) => { event.currentTarget.hidden = true; }} />
            <div><span>{hotel.name || 'BLISS HÔTEL'}</span><small>RAPPORT DE FIN DE SERVICE</small></div>
          </div>
          <div className={styles.reference}><span>Rapport n°</span><strong>{report.id.slice(-10).toUpperCase()}</strong><small>Édité le {generatedAt}</small></div>
        </header>

        <section className={styles.title}>
          <div><p>{shiftLabel(report)}</p><h1 id="shift-report-title">{formatDate(report.shiftDate, hotel.timezone)}</h1></div>
          <span className={styles.badge}>{report.summary.department === 'BAR_RESTAURANT' ? '08 H → 08 H' : report.shiftType === 'DAY' ? 'JOUR' : 'NUIT'}</span>
        </section>

        <section className={styles.metadata}>
          <div><span>{summary.department === 'BAR_RESTAURANT' ? 'Caissier(ère) Bar-Restaurant' : 'Réceptionniste'}</span><strong>{report.user.name}</strong></div>
          <div><span>Début du service</span><strong>{formatDateTime(report.startedAt, hotel.timezone)}</strong></div>
          <div><span>Fin du service</span><strong>{formatDateTime(report.endedAt, hotel.timezone)}</strong></div>
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeading}><span>01</span><h2>Activité opérationnelle</h2></div>
          <div className={styles.metrics}>
            <div><span>Réservations créées</span><strong>{summary.operations.reservationsCreated}</strong></div>
            <div><span>Confirmations</span><strong>{summary.operations.reservationsConfirmed}</strong></div>
            <div><span>Annulations</span><strong>{summary.operations.reservationsCancelled}</strong></div>
            <div><span>Arrivées enregistrées</span><strong>{summary.stayOperations ? stayOperations.checkIns.length : summary.operations.checkIns}</strong></div>
            <div><span>Départs enregistrés</span><strong>{summary.stayOperations ? stayOperations.checkOuts.length : summary.operations.checkOuts}</strong></div>
            <div><span>Folio(s) ouvert(s) ou impayé(s)</span><strong>{summary.openFolios.count}</strong><small>Solde ouvert : {formatMoney(summary.openFolios.balance, hotel.currency)}</small></div>
          </div>
          {summary.department !== 'BAR_RESTAURANT' && (stayOperations.checkIns.length > 0 || stayOperations.checkOuts.length > 0) && <table className={styles.table}>
            <thead><tr><th>Operation</th><th>Client / reservation</th><th>Chambre</th><th>Date et heure</th></tr></thead>
            <tbody>
              {stayOperations.checkIns.map((stay, index) => <tr key={`check-in-${stay.reference}-${index}`}><td>Check-in</td><td>{stay.clientName}<small>{stay.reference}</small></td><td>{stay.roomNumber ?? 'Non attribuee'}</td><td>{formatDateTime(stay.recordedAt, hotel.timezone)}</td></tr>)}
              {stayOperations.checkOuts.map((stay, index) => <tr key={`check-out-${stay.reference}-${index}`}><td>Check-out</td><td>{stay.clientName}<small>{stay.reference}</small></td><td>{stay.roomNumber ?? 'Non attribuee'}</td><td>{formatDateTime(stay.recordedAt, hotel.timezone)}</td></tr>)}
            </tbody>
          </table>}
        </section>

        {summary.salesAgents && <section className={styles.section}>
          <div className={styles.sectionHeading}><span>CIAL</span><h2>Commerciales</h2></div>
          {summary.salesAgents.length ? <table className={styles.table}>
            <thead><tr><th>Commerciale · téléphone</th><th>Client / réservation</th><th>Chambre</th></tr></thead>
            <tbody>{summary.salesAgents.map((entry) => <tr key={entry.reference}><td>{entry.agentName}<small>{entry.agentPhone}</small></td><td>{entry.client}<small>{entry.reference}</small></td><td>{entry.room ?? 'Non attribuée'}</td></tr>)}</tbody>
          </table> : <p className={styles.empty}>Aucune commerciale n’a apporté de client pendant ce service.</p>}
        </section>}

        {summary.commissions && <section className={styles.section}>
          <div className={styles.sectionHeading}><span>COM</span><h2>Commissions déduites de la caisse</h2></div>
          <div className={styles.metrics}><div><span>Total des commissions</span><strong>{formatMoney(summary.commissions.total, hotel.currency)}</strong></div><div><span>Nombre</span><strong>{summary.commissions.count}</strong></div><div><span>Enregistrées par</span><strong>{summary.commissions.registeredBy}</strong></div></div>
          {summary.commissions.entries?.length ? <table className={styles.table}>
            <thead><tr><th>R&eacute;servation</th><th>B&eacute;n&eacute;ficiaire &middot; t&eacute;l&eacute;phone</th><th>Date et heure du retrait</th><th>Montant retiré</th></tr></thead>
            <tbody>{summary.commissions.entries.map((entry, index) => <tr key={`${entry.reservationReference}-${entry.createdAt}-${index}`}><td>{entry.reservationReference}</td><td>{entry.personName ?? "Non renseign&eacute;"}<small>{entry.phone ?? "T&eacute;l&eacute;phone non renseign&eacute;"}</small></td><td>{formatDateTime(entry.createdAt, hotel.timezone)}</td><td><strong>{formatMoney(entry.amount, hotel.currency)}</strong></td></tr>)}</tbody>
          </table> : <p className={styles.empty}>Aucun retrait de commission pendant ce service.</p>}
        </section>}

        {summary.bonuses && <section className={styles.section}>
          <div className={styles.sectionHeading}><span>BON</span><h2>{summary.bonuses.accrued ? 'Bonus logement à verser au réceptionniste' : 'Bonus réceptionniste déduits de la caisse'}</h2></div>
          <div className={styles.metrics}><div><span>{summary.bonuses.accrued ? 'Total des bonus à verser' : 'Total des bonus versés'}</span><strong>{formatMoney(summary.bonuses.total, hotel.currency)}</strong></div><div><span>Nombre</span><strong>{summary.bonuses.count}</strong></div><div><span>Réceptionniste</span><strong>{summary.bonuses.registeredBy}</strong></div></div>
          {summary.bonuses.entries?.length ? <table className={styles.table}>
            <thead><tr><th>Réservation</th><th>Bonus {summary.bonuses.accrued ? 'à verser' : 'versé'} au réceptionniste</th><th>{summary.bonuses.accrued ? 'Date de la réservation' : 'Date et heure du versement'}</th><th>Montant {summary.bonuses.accrued ? 'à verser' : 'versé'}</th></tr></thead>
            <tbody>{summary.bonuses.entries.map((entry, index) => <tr key={`${entry.reservationReference}-${entry.createdAt}-${index}`}><td>{entry.reservationReference}</td><td>{entry.recipient}</td><td>{formatDateTime(entry.createdAt, hotel.timezone)}</td><td><strong>{formatMoney(entry.amount, hotel.currency)}</strong></td></tr>)}</tbody>
          </table> : <p className={styles.empty}>{summary.bonuses.accrued ? 'Aucun bonus à verser sur ce service.' : 'Aucun bonus versé pendant ce service.'}</p>}
          {summary.bonuses.accrued && <p className={styles.note}>Ces montants sont des droits acquis sur le service. Le versement au réceptionniste et la déduction de la caisse sont effectués par la direction, avec une trace dans le journal d’audit.</p>}
        </section>}

        {summary.crossOperations && summary.crossOperations.count > 0 && <section className={styles.section}>
          <div className={styles.sectionHeading}><span>XOP</span><h2>Opérations réalisées sur des dossiers d’autres réceptionnistes</h2></div>
          <p className={styles.note}>Ces opérations ont été effectuées par {report.user.name} sur des réservations enregistrées par un autre réceptionniste.</p>
          <table className={styles.table}>
            <thead><tr><th>Opération</th><th>Client / réservation</th><th>Chambre</th><th>Enregistré par</th><th>Montant</th><th>Date et heure</th></tr></thead>
            <tbody>{summary.crossOperations.entries.map((entry, index) => <tr key={`${entry.kind}-${entry.reference}-${entry.at}-${index}`}><td>{entry.label}</td><td>{entry.clientName}<small>{entry.reference}</small></td><td>{entry.roomNumber ?? '—'}</td><td>{entry.registeredBy}</td><td>{entry.amount ? formatMoney(entry.amount, hotel.currency) : '—'}</td><td>{formatDateTime(entry.at, hotel.timezone)}</td></tr>)}</tbody>
          </table>
        </section>}
        <section className={styles.section}>
          <div className={styles.sectionHeading}><span>02</span><h2>Clients réservés et factures réglées</h2></div>
          <div className={styles.metrics}>
            <div><span>Réservations enregistrées</span><strong>{summary.reservations?.reservationsCount ?? summary.operations.reservationsCreated}</strong></div>
            <div><span>Clients ayant réservé</span><strong>{summary.reservations?.clientsCount ?? 0}</strong></div>
            <div><span>Clients avec facture payée</span><strong>{summary.reservations?.paidClients ?? 0}</strong></div>
            <div><span>Clients restant à payer</span><strong>{summary.reservations?.unpaidClients ?? 0}</strong></div>
            <div><span>Factures soldées pendant ce service</span><strong>{summary.invoicesSettled?.count ?? 0}</strong></div>
          </div>
          {summary.reservations?.clients.length ? <table className={styles.table}>
            <thead><tr><th>Client / réservation</th><th>Chambre(s)</th><th>Client enregistré par</th><th>Règlement à la clôture</th></tr></thead>
            <tbody>{summary.reservations.clients.map((client) => <tr key={`${client.name}-${client.references.join('-')}`}><td>{client.name}<small>{client.references.join(', ')}</small></td><td>{client.rooms?.join(', ') || 'Non attribuée'}</td><td>{client.registeredBy}</td><td>{client.paymentStatus === 'PAYE' ? 'Payé' : 'Non payé'}{client.due && client.paymentStatus === 'NON_PAYE' && <small>Reste dû : {formatMoney(client.due, hotel.currency)}</small>}</td></tr>)}</tbody>
          </table> : <p className={styles.empty}>Aucun client n’a effectué de réservation pendant ce service.</p>}
          {summary.invoicesSettled?.clients.length ? <>
            <h3>Clients ayant soldé une facture pendant le service</h3>
            <table className={styles.table}>
              <thead><tr><th>Client / facture</th><th>Chambre</th><th>Enregistré par</th><th>Facture réglée à</th></tr></thead>
              <tbody>{summary.invoicesSettled.clients.map((client) => <tr key={client.invoiceNumber}><td>{client.clientName}<small>{client.invoiceNumber} · réservation {client.reference}</small></td><td>{client.roomNumber ?? 'Non attribuée'}</td><td>{client.registeredBy}</td><td>{formatDateTime(client.settledAt, hotel.timezone)}</td></tr>)}</tbody>
            </table>
          </> : <p className={styles.empty}>Aucune ancienne facture n’a été soldée pendant ce service.</p>}
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeading}><span>03</span><h2>Encaissements et caisse</h2></div>
          <div className={styles.cashGrid}>
            <div><span>Paiements reçus</span><strong>{summary.payments.count} · {formatMoney(summary.payments.total, hotel.currency)}</strong></div>
            <div><span>Fonds initial</span><strong>{formatMoney(summary.cash.openingAmount, hotel.currency)}</strong></div>
            <div><span>Recettes en espèces</span><strong>{formatMoney(summary.cash.cashReceived, hotel.currency)}</strong></div>
            <div><span>Dépenses en espèces</span><strong>− {formatMoney(summary.cash.cashExpenses, hotel.currency)}</strong></div>
            <div><span>Espèces théoriques</span><strong>{formatMoney(summary.cash.expectedCash, hotel.currency)}</strong></div>
            <div><span>Espèces comptées</span><strong>{formatMoney(summary.cash.countedAmount, hotel.currency)}</strong></div>
            <div className={styles.variance}><span>Écart de caisse</span><strong>{formatMoney(summary.cash.variance, hotel.currency)}</strong></div>
          </div>
          {(summary.reservations?.unpaidTotal !== undefined || summary.department !== 'BAR_RESTAURANT') && <>
            <h3>Impayés · montants dus, non comptés en caisse</h3>
            <div className={styles.cashGrid}>
              {summary.reservations?.unpaidTotal !== undefined && <div><span>Reste dû sur les réservations du service</span><strong>{formatMoney(summary.reservations.unpaidTotal, hotel.currency)}</strong></div>}
              {summary.department !== 'BAR_RESTAURANT' && <div><span>Reste dû sur tous les folios</span><strong>{formatMoney(summary.openFolios.balance, hotel.currency)}</strong></div>}
            </div>
          </>}
          {summary.corrections?.map((item) => <p className={styles.note} key={item.at}>Montant compté corrigé le {formatDateTime(item.at, hotel.timezone)} par {item.by} : {item.before === null ? '—' : formatMoney(item.before, hotel.currency)} → {formatMoney(item.after, hotel.currency)}. Motif : {item.reason}</p>)}
          {summary.payments.byMethod.length > 0 && <div className={styles.methodList}>
            {summary.payments.byMethod.map((method) => <div key={method.code}><span>{method.name}</span><strong>{formatMoney(method.amount, hotel.currency)}</strong></div>)}
          </div>}
        </section>

        {summary.restaurant && <section className={styles.section}>
          <div className={styles.sectionHeading}><span>04</span><h2>Restaurant &amp; service en chambre</h2><strong>{formatMoney(summary.restaurant.total, hotel.currency)}</strong></div>
          <div className={styles.cashGrid}>
            <div><span>{summary.department === 'BAR_RESTAURANT' ? 'Commandes enregistrées' : 'Commandes confirmées par la réception'}</span><strong>{summary.restaurant.ordersCount}</strong></div>
            {summary.restaurant.servedCount !== undefined && <div><span>Commandes servies</span><strong>{summary.restaurant.servedCount}</strong></div>}
            <div><span>Plats et repas</span><strong>{formatMoney(summary.restaurant.foodTotal, hotel.currency)}</strong></div>
            <div><span>Boissons</span><strong>{formatMoney(summary.restaurant.drinkTotal, hotel.currency)}</strong></div>
            <div><span>Petit-dejeuner (chambre / nuit)</span><strong>{formatMoney(summary.restaurant.breakfastTotal, hotel.currency)}</strong></div>
          </div>
        </section>}
        <section className={styles.section}>
          <div className={styles.sectionHeading}><span>{summary.restaurant ? '05' : '04'}</span><h2>Dépenses signalées</h2><strong>{formatMoney(summary.cash.totalExpenses, hotel.currency)}</strong></div>
          {report.expenses.length > 0 ? <table className={styles.table}>
            <thead><tr><th>Désignation</th><th>Moyen de paiement</th><th>Montant</th></tr></thead>
            <tbody>{report.expenses.map((expense) => <tr key={expense.id}><td>{expense.description}</td><td>{expense.paymentMethod.name}</td><td>{formatMoney(expense.amount, hotel.currency)}</td></tr>)}</tbody>
          </table> : <p className={styles.empty}>Aucune dépense signalée sur ce service.</p>}
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeading}><span>{summary.restaurant ? '06' : '05'}</span><h2>État des chambres</h2></div>
          <div className={styles.statusColumns}>
            <div><h3>État opérationnel</h3>{summary.rooms.status.map((item) => <p key={item.status}><span>{statusLabel(item.status)}</span><strong>{item.count}</strong></p>)}</div>
            <div><h3>Service d’entretien</h3>{summary.rooms.housekeeping.map((item) => <p key={item.status}><span>{statusLabel(item.status)}</span><strong>{item.count}</strong></p>)}</div>
          </div>
        </section>

        {report.incidentNotes && <section className={styles.notes}><h2>Incidents et observations</h2><p>{report.incidentNotes}</p></section>}
        {report.handoverNotes && <section className={styles.notes}><h2>Consignes à la relève</h2><p>{report.handoverNotes}</p></section>}

        <footer className={styles.footer}>
          <span>Document généré depuis le système de gestion BLISS HÔTEL.</span>
          <span>Rapport enregistré le {generatedAt}</span>
        </footer>
        <div className={styles.signatures}><div><span>{summary.department === 'BAR_RESTAURANT' ? 'Personnel sortant' : 'Réceptionniste sortant'}</span><strong>{report.user.name}</strong></div><div><span>{summary.department === 'BAR_RESTAURANT' ? 'Relève / visa' : 'Réceptionniste entrant / visa'}</span><strong /></div></div>
      </article>
    </section>
  </div>;
}
