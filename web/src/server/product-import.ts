import 'server-only';
import JSZip from 'jszip';

// Lecture des fichiers d'import de la carte produits : Excel (.xlsx), CSV et
// export articles Sage Saari / Sage 100 (texte délimité, souvent en Windows-1252).

export type ImportFormat = 'auto' | 'xlsx' | 'csv' | 'sage';

export const MENU_CATEGORIES = ['FOOD', 'DRINK', 'BREAKFAST', 'SOFT_DRINK', 'JUICE', 'WATER', 'BEER', 'WINE', 'WHISKY', 'SPIRIT', 'COCKTAIL', 'STARTER', 'DESSERT', 'OTHER'] as const;
export type MenuCategory = (typeof MENU_CATEGORIES)[number];

export type ParsedProductRow = {
  line: number;
  code: string | null;
  name: string;
  category: MenuCategory;
  categoryLabel: string | null;
  description: string | null;
  price: number | null;
  purchasePrice: number | null;
  unit: string | null;
  quantity: number | null;
  errors: string[];
};

export type ParsedImport = { format: Exclude<ImportFormat, 'auto'>; rows: ParsedProductRow[]; unknownHeaders: string[]; headerDetected: boolean };

export const MAX_IMPORT_ROWS = 2000;

type Field = 'code' | 'name' | 'category' | 'description' | 'price' | 'purchasePrice' | 'unit' | 'quantity';

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// En-têtes reconnus (français, anglais et champs Sage AR_*, FA_*, AS_*).
const headerAliases: Record<Field, string[]> = {
  code: ['reference', 'ref', 'refarticle', 'referencearticle', 'code', 'codearticle', 'codeproduit', 'arref', 'sku', 'article'],
  name: ['designation', 'designationarticle', 'nom', 'nomproduit', 'produit', 'libelle', 'ardesign', 'name', 'intitule'],
  category: ['categorie', 'famille', 'codefamille', 'facodefamille', 'family', 'category', 'type', 'rayon', 'faintitule'],
  description: ['description', 'commentaire', 'observation', 'details'],
  price: ['prixdevente', 'prixvente', 'pv', 'arprixven', 'prix', 'prixttc', 'prixventettc', 'prixventeht', 'tarif', 'price', 'pvttc', 'pvht'],
  purchasePrice: ['prixdachat', 'prixachat', 'pa', 'arprixach', 'cout', 'coutachat', 'coutdachat', 'purchaseprice', 'cost', 'arpunet', 'pmp'],
  unit: ['unite', 'unitevente', 'arunitevente', 'unit', 'conditionnement'],
  quantity: ['quantite', 'qte', 'stock', 'qtestock', 'asqtesto', 'stockinitial', 'quantity'],
};

const aliasToField = new Map<string, Field>();
for (const [field, aliases] of Object.entries(headerAliases) as [Field, string[]][]) for (const alias of aliases) aliasToField.set(alias, field);

// Ordre des colonnes d'un export Sage Saari sans ligne d'en-tête.
const sageDefaultOrder: Field[] = ['code', 'name', 'category', 'purchasePrice', 'price', 'unit', 'quantity'];

export function categoryFromLabel(label: string | null | undefined): MenuCategory | null {
  if (!label) return null;
  const upper = label.trim().toUpperCase();
  if ((MENU_CATEGORIES as readonly string[]).includes(upper)) return upper as MenuCategory;
  const value = normalize(label);
  if (!value) return null;
  // Mots courts : on exige un début de mot (« gin » ne doit pas reconnaître « aubergine »).
  const words = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const matches = (key: string) => key.length <= 3
    ? words.some((word) => word === key || word === `${key}s` || word === `${key}x`)
    : key.length <= 4 ? words.some((word) => word.startsWith(key)) : value.includes(key);
  const rules: [MenuCategory, string[]][] = [
    ['BREAKFAST', ['petitdej', 'breakfast']],
    ['BEER', ['biere', 'beer', 'pression', 'lager', 'primus', 'ngok', 'castel', 'heineken']],
    ['WINE', ['vin', 'wine', 'champagne', 'mousseux', 'rose', 'bordeaux']],
    ['WHISKY', ['whisky', 'whiskey', 'bourbon', 'scotch']],
    ['COCKTAIL', ['cocktail', 'mocktail']],
    ['WATER', ['eau', 'water', 'minerale']],
    ['JUICE', ['jus', 'juice', 'nectar']],
    ['SOFT_DRINK', ['soda', 'gazeuse', 'softdrink', 'soft', 'cola', 'limonade', 'energ']],
    ['SPIRIT', ['spiritueux', 'liqueur', 'rhum', 'vodka', 'gin', 'cognac', 'tequila', 'aperitif', 'digestif', 'alcool', 'spirit']],
    ['STARTER', ['entree', 'starter', 'salade']],
    ['DESSERT', ['dessert', 'patisserie', 'glace', 'gateau']],
    ['DRINK', ['boisson', 'drink', 'cafe', 'the', 'infusion']],
    ['FOOD', ['plat', 'cuisine', 'repas', 'food', 'resto', 'restaurant', 'grillade', 'menu', 'accompagnement', 'snack']],
  ];
  for (const [category, keys] of rules) if (keys.some(matches)) return category;
  return null;
}

export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let text = raw.replace(/[\s  ]/g, '').replace(/(fcfa|xaf|cfa|f)$/i, '');
  if (!text) return null;
  // "1.500,50" -> "1500.50" ; "1,500.50" -> "1500.50" ; "1500,5" -> "1500.5"
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) text = lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  else if (lastComma > -1) text = text.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return Number.NaN;
  return Number(text);
}

function decodeText(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function detectDelimiter(sample: string): string {
  const firstLines = sample.split(/\r?\n/).filter((line) => line.trim()).slice(0, 5);
  let best = ';';
  let bestScore = -1;
  for (const candidate of ['\t', ';', ',', '|']) {
    const counts = firstLines.map((line) => line.split(candidate).length - 1);
    const min = Math.min(...counts);
    if (min > bestScore) { best = candidate; bestScore = min; }
  }
  return best;
}

export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index += 1; } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells) => cells.map((value) => value.trim())).filter((cells) => cells.some((value) => value !== ''));
}

const xmlEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (value: string) => value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
  if (entity[0] === '#') return String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10));
  return xmlEntities[entity] ?? match;
});
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => decodeXml(match[1])).join('');

function columnIndex(reference: string) {
  const letters = reference.replace(/\d+/g, '').toUpperCase();
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

async function openWorkbook(buffer: Buffer) {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(buffer); } catch { throw new Error('Fichier Excel illisible : enregistrez-le au format .xlsx.'); }
  const sharedXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  const shared = sharedXml ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => textOf(match[1])) : [];

  // Feuilles dans l'ordre du classeur, d'après workbook.xml et ses relations.
  const workbook = await zip.file('xl/workbook.xml')?.async('string') ?? '';
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string') ?? '';
  const relations = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((match) => match[0]);
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].flatMap((match) => {
    const relation = match[0].match(/\br:id="([^"]+)"/)?.[1];
    const target = relations.find((tag) => tag.includes(`Id="${relation}"`))?.match(/Target="([^"]+)"/)?.[1];
    if (!target) return [];
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return zip.file(path) ? [{ name: decodeXml(match[0].match(/\bname="([^"]*)"/)?.[1] ?? ''), path }] : [];
  });
  return { zip, shared, sheets };
}

function sheetRows(sheet: string, shared: string[]) {
  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cellMatch[1];
      const body = cellMatch[2] ?? '';
      const reference = attributes.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attributes.match(/\bt="([^"]+)"/)?.[1];
      const rawValue = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 's' && rawValue !== undefined) value = shared[Number(rawValue)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (rawValue !== undefined) value = decodeXml(rawValue);
      const index = reference ? columnIndex(reference) : cells.length;
      while (cells.length < index) cells.push('');
      cells[index] = value.trim();
    }
    if (cells.some((value) => value !== '')) rows.push(cells);
  }
  return rows;
}

export async function parseXlsx(buffer: Buffer): Promise<string[][]> {
  const { zip, shared, sheets } = await openWorkbook(buffer);
  const path = sheets[0]?.path ?? Object.keys(zip.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()[0];
  if (!path) throw new Error('Aucune feuille trouvée dans le fichier Excel.');
  return sheetRows(await zip.file(path)!.async('string'), shared);
}

export async function parseXlsxSheets(buffer: Buffer) {
  const { zip, shared, sheets } = await openWorkbook(buffer);
  return Promise.all(sheets.map(async (sheet) => ({ name: sheet.name, rows: sheetRows(await zip.file(sheet.path)!.async('string'), shared) })));
}

function mapHeader(cells: string[]) {
  const mapping = new Map<number, Field>();
  const unknown: string[] = [];
  cells.forEach((cell, index) => {
    const field = aliasToField.get(normalize(cell));
    if (field && ![...mapping.values()].includes(field)) mapping.set(index, field);
    else if (cell.trim()) unknown.push(cell.trim());
  });
  return { mapping, unknown };
}

export async function parseProductFile(buffer: Buffer, fileName: string, requested: ImportFormat): Promise<ParsedImport> {
  const isZip = buffer.length > 3 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const extension = fileName.toLowerCase().split('.').pop() ?? '';
  const format: ParsedImport['format'] = requested !== 'auto' ? requested : isZip || extension === 'xlsx' ? 'xlsx' : ['txt', 'sag', 'sage'].includes(extension) ? 'sage' : 'csv';
  if (format === 'xlsx' && !isZip) throw new Error('Ce fichier n’est pas un classeur Excel .xlsx. Pour un ancien .xls, enregistrez-le d’abord en .xlsx ou en CSV.');
  if (format !== 'xlsx' && isZip) throw new Error('Ce fichier ressemble à un classeur Excel : choisissez le format Excel.');

  const table = format === 'xlsx' ? await parseXlsx(buffer) : parseDelimited(decodeText(buffer));
  if (!table.length) throw new Error('Le fichier ne contient aucune ligne.');

  let { mapping, unknown } = mapHeader(table[0]);
  let headerDetected = [...mapping.values()].includes('name');
  let dataStart = 1;
  if (!headerDetected) {
    if (format !== 'sage') throw new Error('En-têtes non reconnus : la première ligne doit nommer les colonnes (au minimum « Désignation » ou « Nom », et « Prix de vente »).');
    // Export Sage Saari sans en-tête : ordre standard des colonnes.
    mapping = new Map(sageDefaultOrder.map((field, index) => [index, field]));
    unknown = [];
    dataStart = 0;
    headerDetected = false;
  }

  const body = table.slice(dataStart);
  if (body.length > MAX_IMPORT_ROWS) throw new Error(`Le fichier contient ${body.length} lignes : la limite est de ${MAX_IMPORT_ROWS} produits par import.`);

  const rows: ParsedProductRow[] = body.map((cells, offset) => {
    const value = (field: Field) => {
      for (const [index, mapped] of mapping) if (mapped === field) return (cells[index] ?? '').trim();
      return '';
    };
    const errors: string[] = [];
    const name = value('name').replace(/\s+/g, ' ').slice(0, 160);
    const code = value('code').slice(0, 60) || null;
    const categoryLabel = value('category') || null;
    const price = parseAmount(value('price'));
    const purchasePrice = parseAmount(value('purchasePrice'));
    const quantity = parseAmount(value('quantity'));
    if (name.length < 2) errors.push('Désignation manquante');
    if (price !== null && (!Number.isFinite(price) || price < 0)) errors.push('Prix de vente invalide');
    if (purchasePrice !== null && (!Number.isFinite(purchasePrice) || purchasePrice < 0)) errors.push('Prix d’achat invalide');
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) errors.push('Quantité invalide');
    return {
      line: offset + dataStart + 1,
      code,
      name,
      category: categoryFromLabel(categoryLabel) ?? categoryFromLabel(name) ?? 'OTHER',
      categoryLabel,
      description: value('description').slice(0, 500) || null,
      price: price !== null && Number.isFinite(price) ? price : null,
      purchasePrice: purchasePrice !== null && Number.isFinite(purchasePrice) ? purchasePrice : null,
      unit: value('unit').slice(0, 30) || null,
      quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null,
      errors,
    };
  });
  return { format, rows, unknownHeaders: unknown, headerDetected };
}
