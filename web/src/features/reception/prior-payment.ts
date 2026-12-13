/**
 * Encaissement d'une réservation faite avant la mise en service du logiciel.
 * Ce préfixe de libellé distingue ces paiements des acomptes : ils soldent une
 * ancienne réservation et ne doivent jamais être imputés comme avoir sur un folio.
 */
export const priorPaymentPrefix = 'Réservation antérieure';

export const priorPaymentDescription = (details: string) => `${priorPaymentPrefix} · ${details}`.slice(0, 200);

/**
 * Filtré en mémoire : un `startsWith` Prisma produit un LIKE que la base de
 * production refuse (erreur 1267, mélange de collations), d’où une erreur 500.
 */
export const isPriorPayment = (payment: { description: string | null }) =>
  payment.description?.startsWith(priorPaymentPrefix) ?? false;
