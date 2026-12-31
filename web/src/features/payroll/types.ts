export type Payment = { id: string; amount: string; paidOn: string; method: string | null; note: string | null; by: string };
export type Entry = { id: string; month: string; amount: string; paid: string; note: string | null; validatedAt: string | null; validatedByName: string | null; payments: Payment[] };
export type Employee = { id: string; name: string; position: string | null; monthlySalary: string | null; active: boolean; debt: string; entries: Entry[] };
export type PayrollData = {
  today: string;
  months: string[];
  paymentMethods: { id: string; name: string }[];
  pending: number;
  debt: string;
  totals: { month: string; revenue: string; salaries: string }[];
  can: { manage: boolean; validate: boolean };
  employees: Employee[];
};

/** Postes de l'hôtel proposés à la sélection (ne crée aucun rôle ni compte). */
export const hotelPositions = [
  'Directeur Général',
  'Administrateur Hôtel',
  'Comptable',
  'Réceptionniste',
  'Gouvernante',
  'Femme de chambre',
  'Agent d’entretien',
  'Service de buanderie',
  'Commercial',
  'Caissier(ère) Bar-Restaurant',
  'Serveuse',
];
