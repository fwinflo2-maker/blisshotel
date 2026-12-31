import 'server-only';
import { parseAmount, parseXlsxSheets } from './product-import';

// Lecture du classeur « dette salaires » : une feuille par mois, avec un tableau
// des salaires (N°, nom, poste, salaire…) puis un tableau des avances (6 colonnes).

export type ImportedSalary = { month: string; name: string; position: string | null; salary: number | null; note: string | null; advances: number[] };

const monthNames = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const plain = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function monthOfSheet(name: string) {
  const match = plain(name).match(/^([a-z]+)\s+(20\d{2})$/);
  const index = match ? monthNames.indexOf(match[1]) : -1;
  return index < 0 ? null : `${match![2]}-${String(index + 1).padStart(2, '0')}`;
}

export async function parsePayrollWorkbook(buffer: Buffer): Promise<ImportedSalary[]> {
  const result: ImportedSalary[] = [];
  for (const sheet of await parseXlsxSheets(buffer)) {
    const month = monthOfSheet(sheet.name);
    if (!month) continue;
    const byNumber = new Map<string, ImportedSalary>();
    let table: 'salaries' | 'advances' | null = null;
    for (const cells of sheet.rows) {
      const cell = (index: number) => (cells[index] ?? '').trim();
      if (plain(cell(0)).startsWith('n°')) { table = plain(cell(2)).startsWith('avance') ? 'advances' : 'salaries'; continue; }
      const number = cell(0);
      if (!/^\d+(\.0+)?$/.test(number)) continue;
      const key = String(Number(number));
      if (table === 'salaries' && cell(1).length >= 2) {
        const salary = parseAmount(cell(3));
        byNumber.set(key, { month, name: cell(1).replace(/\s+/g, ' ').slice(0, 160), position: cell(2).slice(0, 100) || null, salary: salary !== null && Number.isFinite(salary) && salary >= 0 ? salary : null, note: cell(7).slice(0, 300) || null, advances: [] });
      } else if (table === 'advances') {
        const row = byNumber.get(key);
        if (row) row.advances = [2, 3, 4, 5, 6, 7].map((index) => parseAmount(cell(index))).filter((value): value is number => value !== null && Number.isFinite(value) && value > 0);
      }
    }
    result.push(...byNumber.values());
  }
  return result;
}
