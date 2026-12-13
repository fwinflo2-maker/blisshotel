// Recherche internet, comme dans AZsellpro+ : l'encyclopédie Wikipédia (API publique,
// sans clé). Seuls les mots de la question sont envoyés, aucune donnée lue dans la base.

import { normalize } from './engine-text';

const prefix = /^(recherche(r)?( (sur )?internet)?|cherche(r)?( (sur )?internet)?|google|internet|c est quoi|c est qui|qu est ce que|qu est ce qu|definition( de| du| des)?|definis|explique moi|explique|que signifie|que veut dire|qui est|parle moi de)\s+/;

export async function webSearch(question: string): Promise<string> {
  const term = normalize(question).replace(prefix, '').replace(/^(un|une|le|la|les|l|d|de|du|des)\s+/, '').trim() || question;
  const headers = { 'User-Agent': 'BlissHotelAssistant/1.0', 'Api-User-Agent': 'BlissHotelAssistant/1.0' };
  const google = `[rechercher sur Google](https://www.google.com/search?q=${encodeURIComponent(question).replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
  const article = (key: string) => `https://fr.wikipedia.org/wiki/${encodeURIComponent(key).replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
  try {
    const search = await fetch(`https://fr.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(term)}&limit=4`, { headers, signal: AbortSignal.timeout(8000) });
    const { pages = [] } = await search.json() as { pages?: { key: string; title: string; description?: string | null }[] };
    if (!pages.length) return `Je n’ai rien trouvé dans l’encyclopédie pour « ${term} ». Vous pouvez ${google}.`;
    const response = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pages[0].key)}`, { headers, signal: AbortSignal.timeout(8000) });
    const summary = await response.json() as { title?: string; extract?: string };
    return [
      `🌐 **${summary.title ?? pages[0].title}**`,
      summary.extract ?? pages[0].description ?? '',
      `Source : [Wikipédia](${article(pages[0].key)})`,
      pages.length > 1 ? `Voir aussi : ${pages.slice(1).map((page) => `[${page.title}](${article(page.key)})`).join(' · ')}` : '',
      `Pour plus de résultats : ${google}.`,
    ].filter(Boolean).join('\n\n');
  } catch {
    return `La recherche internet ne répond pas pour le moment. Vous pouvez ${google}.`;
  }
}
