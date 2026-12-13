// Mode d'emploi du programme, tel que le Propriétaire le voit. Les noms de menus et de
// boutons doivent rester identiques à ceux des écrans : mettre à jour les deux ensemble.

import { plain } from './owner-assistant-text';

const entries: [RegExp, string][] = [
  [/programme|application|logiciel|systeme|menu|que (peux|sais) tu|aide/,
    'Le programme couvre tout l’hôtel :\n• Réception : réservations, arrivées et départs, clients, factures, caisse\n• Bar-restaurant : ventes, commandes, stock\n• Comptabilité : encaissements, dépenses, créances, carte et dépôts\n• Housekeeping : ménage et inspections\n• Propriétaire : tableau de bord, historiques, rapports, chambres, tarifs et équipe\nDemandez-moi « comment… » pour n’importe laquelle de ces tâches.'],
  [/caissier|serveu/,
    'Comptes caissier(ère)s du bar : menu « Équipe » de votre espace, ou la page « Bar & restaurant » de la Comptabilité, bouton « Créer le compte ».'],
  [/permission|droit|acces|administrateur/,
    'Menu « Permissions des administrateurs » : choisissez ce que chaque Administrateur Hôtel peut faire. Pour lui confier des chambres, utilisez « Attribution des chambres ».'],
  [/compte|employe|utilisateur|personnel|equipe|receptionniste|mot de passe/,
    'Menu « Équipe » : vous y créez les comptes du personnel, les modifiez et suivez leur activité. Chacun change son mot de passe depuis son profil.'],
  [/tarif|prix/,
    'Les tarifs se règlent dans « Chambres & tarifs ». Pour un changement groupé, ouvrez « Vue d’ensemble », onglet « Finances », en bas de page.'],
  [/bonus|prime/,
    '« Vue d’ensemble » > onglet « Équipe » > « Bonus logement de réception » : le solde de chaque réceptionniste, avec le bouton de versement. La liste peut être imprimée.'],
  [/commission|apporteur/,
    '« Vue d’ensemble » > onglet « Équipe » : totaux par réceptionniste et liste des bénéficiaires, imprimable.'],
  [/rapport|cloture de service/,
    'Menu « Rapports de service » (ou « Vue d’ensemble » > « Registre »). Un rapport est créé à la clôture de chaque caisse ; « Voir / PDF » permet de l’imprimer.'],
  [/anterieur|reservation passee|avant le logiciel/,
    'À la réception : « Ma caisse » > « Encaisser une réservation antérieure » pour l’argent reçu aujourd’hui sur une ancienne réservation. Pour enregistrer un séjour déjà terminé : « Réservations » > « Saisir une réservation passée ».'],
  [/caisse/,
    'La réception ouvre sa caisse dans « Ma caisse » > « Ouvrir ma session de caisse », puis la ferme avec « Clôturer la caisse et enregistrer le rapport ». Les écarts apparaissent dans votre onglet « Finances ».'],
  [/reservation|reserver|arrivee|check ?in|enregistrer un client/,
    'À la réception, menu « Réservations » pour créer la réservation (« Créer la réservation »), puis « Réception / Séjours » pour le check-in. La fiche client peut être créée depuis le même formulaire.'],
  [/depart|check ?out|prolong|changer de chambre/,
    'À la réception, menu « Réception / Séjours » : check-out, prolongation, changement de chambre et occupants.'],
  [/factur|folio|avoir|acompte/,
    'À la réception, menu « Factures » : ouvrez le folio du client, ajoutez les prestations, encaissez un acompte, puis « Créer la facture ».'],
  [/stock|depot|transfer|achat|inventaire/,
    'En Comptabilité, page « Inventaire » : achats et transferts entre le dépôt principal et le dépôt ventes. Le comptage quotidien se fait au bar, menu « Comptage du stock ».'],
  [/carte|produit|boisson|plat|import/,
    'En Comptabilité, page « Carte produits » : ajouter, modifier, supprimer ou importer les articles vendus au bar-restaurant.'],
  [/vente|commande|restaurant|\bbar\b/,
    'La caissière du bar ouvre sa caisse puis utilise « Nouvelle vente ». Pour un client logé, la commande passe sur son folio après validation à la réception. Vous consultez tout dans « Historique Bar-Restaurant ».'],
  [/chambre/,
    'Menu « Chambres & tarifs » pour les chambres, « Attribution des chambres » pour les confier à un administrateur.'],
  [/client|sejour/,
    'Menu « Clients et séjours » : les fiches clients et leur historique. Pour saisir un ancien séjour : « Saisie rétroactive des séjours ».'],
  [/annul/,
    'La réception annule depuis « Réservations ». Vous retrouvez la liste dans « Annulations Réception ».'],
  [/impaye|dette|creance/,
    '« Vue d’ensemble » > onglet « Finances » > « Créances », ou la page « Créances clients » de la Comptabilité. L’encaissement se fait à la réception, menu « Factures ».'],
  [/depense/,
    'Les dépenses sont saisies par la réception à la clôture de caisse. Vous les consultez dans « Vue d’ensemble » > « Finances » ou en Comptabilité, « Dépenses de service ».'],
  [/statistique|graphique|performance/,
    'Menu « Statistiques » pour les courbes et la répartition des paiements ; la performance des réceptionnistes est dans « Vue d’ensemble » > « Équipe ».'],
  [/export|csv|excel|imprim/,
    'La Comptabilité propose « Exporter CSV » et « Imprimer ». Les rapports de service, commissions et bonus s’impriment depuis votre espace.'],
  [/parametre|devise|fuseau|nom de l hotel/,
    'Menu « Paramètres de l’hôtel ».'],
  [/journal|historique|audit|qui a fait/,
    '« Historique réception » et « Historique Bar-Restaurant » détaillent les opérations ; « Vue d’ensemble » > « Registre » montre le journal récent.'],
];

const actions = 'creer|ajouter|modifier|changer|supprimer|importer|annuler|ouvrir|cloturer|verser|imprimer|transferer|attribuer|facturer|enregistrer|reserver|exporter';
const howTo = new RegExp(`comment (?!va)|ou (se |est ce |trouver|voir|puis|dois|trouve)|a quoi sert|c est quoi|qu est ce|explique|mode d emploi|que (peux|sais) tu|\\baide\\b|^(${actions})\\b|(je (veux|voudrais|peux|dois)|pour|besoin de) (${actions})\\b`);

/** Réponse « mode d'emploi », ou null si la question n'en demande pas une. */
export function guide(question: string): string | null {
  const text = plain(question).trim();
  if (!howTo.test(text)) return null;
  // Le sujet général « programme » ne passe qu'en dernier recours.
  const [general, ...specific] = entries;
  return (specific.find(([pattern]) => pattern.test(text)) ?? (general[0].test(text) ? general : undefined))?.[1] ?? null;
}
