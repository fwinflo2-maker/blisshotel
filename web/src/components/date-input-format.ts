const pad = (value: number) => String(value).padStart(2, '0');

/** 2026-12-13 → 13/12/2026 */
export function formatFrenchDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

/** 13/12/2026 → 2026-12-13 ; chaîne vide si la date n’existe pas. */
export function parseFrenchDate(text: string) {
  const match = /^\s*(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})\s*$/.exec(text) ?? /^\s*(\d{2})(\d{2})(\d{4})\s*$/.exec(text);
  if (!match) return '';
  const iso = `${match[3]}-${pad(Number(match[2]))}-${pad(Number(match[1]))}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : '';
}

/** Décale un mois AAAA-MM. */
export function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** Jours d’un mois, précédés de cases vides pour une semaine commençant le lundi. */
export function calendarDays(month: string) {
  const [year, number] = month.split('-').map(Number);
  const offset = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return [
    ...Array<string>(offset).fill(''),
    ...Array.from({ length }, (_, index) => `${month}-${pad(index + 1)}`),
  ];
}
