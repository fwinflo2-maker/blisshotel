// Questions sur le personnel : listes par métier, fiche d'une personne, meilleur réceptionniste.

import { money } from './owner-assistant-domain';
import { plain } from './owner-assistant-text';

/** Compte tel que renvoyé par /api/super-admin/users. */
export type StaffUser = { name: string; active: boolean; lastLoginAt: string | null; role: { code: string; name: string } | null };

export type PerformanceRow = { name: string; clientsCreated: number; closedSessions: number; paymentsCount: number; sales: string };

const roles: { code: string; label: string; pattern: RegExp }[] = [
  { code: 'RECEPTIONIST', label: 'réceptionniste(s)', pattern: /recept?ion+ist/ },
  { code: 'BAR_SERVER', label: 'caissier(ère)(s) du bar', pattern: /caissi|serveu|barman/ },
  { code: 'ACCOUNTANT', label: 'comptable(s)', pattern: /comptable/ },
  { code: 'GENERAL_MANAGER', label: 'directeur(s)', pattern: /directeu|directrice/ },
  { code: 'HOTEL_ADMIN', label: 'administrateur(s) hôtel', pattern: /administrateu|\badmins?\b/ },
  { code: 'OWNER', label: 'propriétaire(s)', pattern: /proprietaire/ },
];

// Ces mots signalent une question d'argent ou de rapport, traitée par les chiffres.
const aboutFigures = /vente|vendu|encaiss|bonus|prime|commission|caisses?\b|ecart|rapport|depense|journal/;

export const asksRanking = (question: string) => /(meilleur|performan|classement|plus performant|travaille le (plus|mieux))/.test(plain(question))
  && /recept?ion+ist|employe|personnel|equipe|performan/.test(plain(question));

export function asksAboutStaff(question: string) {
  const text = plain(question);
  if (aboutFigures.test(text)) return false;
  return roles.some((role) => role.pattern.test(text)) || /equipe|personnel|employe|collaborat|staff|qui travaille|connecte|connexion/.test(text);
}

const lastSeen = (user: StaffUser) => {
  const seen = user.lastLoginAt
    ? `dernière connexion le ${new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(user.lastLoginAt))}`
    : 'jamais connecté(e)';
  return user.active ? seen : `compte suspendu, ${seen}`;
};

export function staffAnswer(question: string, users: StaffUser[]): string {
  const text = plain(question);
  const role = roles.find((item) => item.pattern.test(text));
  if (role) {
    const found = users.filter((user) => user.role?.code === role.code);
    if (!found.length) return `Je ne trouve aucun compte ${role.label.replaceAll('(s)', '')}.`;
    return `Vous avez ${found.length} ${role.label} :\n${found.map((user) => `• ${user.name} : ${lastSeen(user)}`).join('\n')}`;
  }
  if (!users.length) return 'Aucun compte du personnel pour le moment.';
  const byRole = new Map<string, string[]>();
  for (const user of users) byRole.set(user.role?.name ?? 'Sans rôle', [...(byRole.get(user.role?.name ?? 'Sans rôle') ?? []), user.active ? user.name : `${user.name} (suspendu)`]);
  return `Votre équipe compte ${users.length} compte(s) :\n${[...byRole].map(([name, names]) => `• ${name} : ${names.join(', ')}`).join('\n')}`;
}

/** Fiche des personnes dont le nom figure dans la question, ou null. */
export function personAnswer(question: string, users: StaffUser[]): string | null {
  const words = new Set(plain(question).split(/[^a-z0-9]+/).filter((word) => word.length > 2));
  const found = users.filter((user) => plain(user.name).split(/[^a-z0-9]+/).some((part) => part.length > 2 && words.has(part)));
  return found.length ? found.map((user) => `${user.name}, ${user.role?.name ?? 'sans rôle'} : ${lastSeen(user)}.`).join('\n') : null;
}

export function rankingAnswer(rows: PerformanceRow[], label: string): string {
  const active = rows.filter((row) => row.clientsCreated || row.paymentsCount || row.closedSessions).sort((a, b) => Number(b.sales) - Number(a.sales));
  if (!active.length) return `Aucune activité de réception ${label}.`;
  return `Classement des réceptionnistes ${label}, selon les montants encaissés :\n${active.slice(0, 8).map((row, index) => `${index + 1}. ${row.name} : ${money(row.sales)}, ${row.paymentsCount} paiement(s), ${row.clientsCreated} client(s) enregistré(s)`).join('\n')}`;
}
