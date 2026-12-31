export const isMonthKey = (value: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);

export function shiftMonth(month: string, offset: number) {
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index - 1 + offset, 1)).toISOString().slice(0, 7);
}

/** Les `size` mois qui se terminent à `end` inclus, du plus ancien au plus récent. */
export const monthWindow = (end: string, size: number) => Array.from({ length: size }, (_, index) => shiftMonth(end, index - size + 1));

const format = (month: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...options }).format(new Date(`${month}-01T00:00:00Z`));
export const monthLabel = (month: string) => format(month, { month: 'long', year: 'numeric' });
export const monthShort = (month: string) => format(month, { month: 'short' }).replace('.', '');

export const fcfa = (value: string | number) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(value))} FCFA`;
export const compact = (value: string | number) => new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(value));
