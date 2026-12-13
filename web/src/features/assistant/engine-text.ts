// Compréhension des questions, sur le modèle de l'assistant Azi d'AZsellpro+ :
// vocabulaire courant ramené aux mots du moteur, mots utiles, fautes de frappe tolérées.

import { plain } from './owner-assistant-text';

export const normalize = (text: string) => plain(text).replace(/[^a-z0-9%\s]/g, ' ').replace(/\s+/g, ' ').trim();

const words = (alternatives: string) => new RegExp(`(?<![a-z0-9])(?:${alternatives})(?![a-z0-9])`, 'g');

const synonyms: [RegExp, string][] = [
  [words('factu|fact'), 'facture'],
  [words('momo|mobile money|orange money|airtel money'), 'paiement mobile money'],
  [words('gain|gains|benef'), 'benefice'],
  [words('sous|pognon|fric|liquidites?|tresorerie'), 'argent'],
  [words('proprio'), 'proprietaire'],
  [words('recep'), 'receptionniste'],
  [words('resa|resas|booking'), 'reservation'],
  [words('n ont pas paye|n a pas paye|non payes?|non regles?|pas payes?|mauvais payeurs?|me doivent|nous doivent|qui doit'), 'impaye dette'],
  [words('combien (il )?reste|en rayon'), 'stock'],
];

export const expand = (normalized: string) => synonyms.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), normalized);

const stop = new Set('le la les un une des de du d l au aux a et ou en sur pour par dans je j tu il elle on nous vous ils me m te se s mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs ce cet cette ces ca c qui que qu quoi est sont suis etre ai as peux peut puis pouvez veux voudrais faut comment svp stp bien plus tres y ne pas si avec sans quel quelle quels quelles moi toi lui aide aider besoin dois doit donne montre dis liste'.split(' '));

export const tokens = (normalized: string) => normalized.split(' ').filter((token) => token && !stop.has(token));

/** Distance d'édition bornée, pour les fautes de frappe. */
function near(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= max;
}

/** Égalité, pluriel, radical commun (5 lettres et plus) ou une petite faute. */
export function matches(token: string, keyword: string) {
  const strip = (word: string) => word.replace(/(s|x)$/, '');
  if (strip(token) === strip(keyword)) return true;
  const min = Math.min(token.length, keyword.length);
  if (min >= 5 && (token.startsWith(keyword.slice(0, min)) || keyword.startsWith(token.slice(0, min)))) return true;
  return min >= 6 && near(token, keyword, min >= 10 ? 2 : 1);
}

export const has = (found: string[], wanted: string) => wanted.split(' ').some((word) => found.some((token) => matches(token, word)));

/** Les trois exemples qui ressemblent le plus à une question non comprise. */
export function closest(question: string, examples: string[]) {
  const found = tokens(expand(normalize(question)));
  return examples
    .map((example) => ({ example, score: tokens(normalize(example)).filter((word) => found.some((token) => matches(token, word))).length }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.example);
}
