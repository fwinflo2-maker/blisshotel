import 'server-only';
import { db } from './db';
import { hotelConfiguration } from './hotel';
import { hotelDateKey } from './reception';
import * as data from './assistant-data';
import { GET as ownerOverview } from '@/app/api/owner/overview/route';
import { GET as accountingOverview } from '@/app/api/accounting/overview/route';
import { answer, asksAboutGuests, detectPeriod, detectTopic, guestAnswer, type OwnerFigures, type Period, type RoomBoard, type Topic } from '@/features/assistant/owner-assistant-domain';
import { guide } from '@/features/assistant/program-guide';
import { asksAboutStaff, asksRanking, personAnswer, rankingAnswer, staffAnswer, type PerformanceRow, type StaffUser } from '@/features/assistant/staff';
import { closest, expand, has, normalize, tokens } from '@/features/assistant/engine-text';
import { correctTypos } from '@/features/assistant/owner-assistant-text';
import { webSearch } from '@/features/assistant/web-search';

// Assistant Bliss : moteur entièrement algorithmique, sans modèle d'IA, construit
// comme Azi d'AZsellpro+ (normalisation, intentions, questions de suite, chiffres
// commentés, mode d'emploi, suggestions, puis encyclopédie).

export type AssistantMessage = { role: 'user' | 'assistant'; content: string };

const examples = [
  'Bilan du mois', 'Commissions du mois', 'Combien ai-je encaissé hier ?', 'Dépenses de cette semaine', 'Qui me doit de l’argent ?',
  'Quels sont mes réceptionnistes ?', 'Quel est mon meilleur réceptionniste ?', 'Qui est logé ?', 'Chambres libres',
  'Prochaines réservations', 'Articles les plus vendus', 'Stock en alerte', 'Caisses ouvertes', 'Écarts de caisse',
  'Paiements par mode', 'Chambres à nettoyer', 'Incidents en cours', 'Comment créer un compte caissier ?',
];

async function read<T>(response: Response): Promise<T> {
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? 'Vos données sont momentanément indisponibles.');
  return body;
}

// Les chiffres viennent des mêmes calculs que les tableaux de bord, avec leurs contrôles d'accès.
async function overview(period: Period) {
  const query = new URLSearchParams({ from: period.from, to: period.to });
  return read<OwnerFigures>(await ownerOverview(new Request(`http://assistant.local/api/owner/overview?${query}`)));
}

const roomBoard = async () => (await read<{ roomBoard: RoomBoard }>(await accountingOverview(new Request('http://assistant.local/api/accounting/overview')))).roomBoard;

const staffList = async (): Promise<StaffUser[]> => (await db.user.findMany({ orderBy: { name: 'asc' }, take: 300, select: { name: true, active: true, lastLoginAt: true, role: { select: { code: true, name: true } } } }))
  .map((user) => ({ ...user, lastLoginAt: user.lastLoginAt?.toISOString() ?? null }));

/** Lecture commentée d'un bilan, par règles simples (comme la synthèse d'Azi). */
function insights(figures: OwnerFigures) {
  const { finance, cash, rooms } = figures;
  const collected = Number(finance.collected);
  const previous = Number(finance.previousCollected);
  const notes: string[] = [];
  if (previous > 0) notes.push(collected >= previous ? 'Les encaissements progressent.' : 'Les encaissements reculent : surveillez l’occupation et les ventes du bar.');
  if (Number(finance.expenses) > collected) notes.push('Les dépenses dépassent les encaissements de la période.');
  if (Number(finance.outstanding) > collected) notes.push('Les impayés dépassent les encaissements : relancez les plus gros soldes.');
  if (rooms.total && rooms.occupancyRate < 30) notes.push('L’occupation est faible en ce moment.');
  if (cash.discrepancies.length) notes.push('Vérifiez les écarts de caisse.');
  return notes.length ? `\n\n**Lecture :** ${notes.join(' ')}` : '';
}

const periodWords = /aujourd.?hui|avant[ -]hier|hier|cette semaine|la semaine derni[eè]re|ce mois(-ci)?|le mois dernier|cette ann[ée]e/i;

async function reply(question: string, history: AssistantMessage[], userId: string, firstName: string): Promise<string> {
  const hotel: data.Hotel = await hotelConfiguration();
  const today = hotelDateKey(new Date(), hotel.timezone);
  let text = normalize(question);

  if (/^(recherche|cherche|google|internet)\b/.test(text)) return webSearch(question);

  const all = text.split(' ');
  if (all.length <= 4 && all.some((word) => ['bonjour', 'bonsoir', 'salut', 'hello', 'coucou', 'bjr', 'slt'].includes(word))) {
    return `Bonjour ${firstName} 👋 ${await data.statusLine(userId)}\n\nQue souhaitez-vous savoir ? Par exemple « bilan du mois » ou « qui me doit de l’argent ? ».`;
  }
  if (all.length <= 4 && ['merci', 'super', 'parfait', 'genial', 'top', 'ok', 'cool'].includes(all[0])) {
    return `Avec plaisir, ${firstName} ! Je reste là si besoin.`;
  }

  // Question de suite (« et hier ? », « et pour Marie ? ») : on la rattache à la précédente.
  let asked = question;
  const followUp = /^(et|ensuite|aussi|pareil|meme chose)( |$)/.test(text) || (all.length <= 3 && /^(pour|avec|chez|de) /.test(text));
  const previous = followUp ? history.slice(0, -1).reverse().find((message) => message.role === 'user') : undefined;
  if (previous) {
    const rest = text.replace(/^(et|ensuite|aussi|pareil|meme chose) +/, '');
    const restPeriod = detectPeriod(rest, today);
    const restTopic = detectTopic(rest);
    // « et hier ? » garde le sujet ; « et les dépenses ? » garde la période.
    if (restPeriod && !restTopic) asked = `${previous.content.replace(periodWords, '')} ${rest}`;
    else if (restTopic && !restPeriod) asked = `${rest} ${previous.content.match(periodWords)?.[0] ?? ''}`;
    else if (!restPeriod) asked = `${previous.content} ${rest}`;
    text = normalize(asked);
  }

  // Une question mal orthographiée est relue avec les mots clés les plus proches.
  if (!detectTopic(asked) && !asksAboutStaff(asked) && !asksAboutGuests(asked)) asked = correctTypos(asked);

  const found = tokens(expand(text));
  const period = detectPeriod(asked, today);
  const span = period ?? detectPeriod('ce mois', today)!;

  const explanation = guide(asked);
  if (explanation) return explanation;

  if (has(found, 'notification message')) return data.statusLine(userId);
  if (/(presente|parle moi de|infos? sur) (l |mon |notre )?(hotel|etablissement)|heures? d (arrivee|depart)/.test(text)) return data.hotelAnswer(hotel);
  if (has(found, 'categorie categories')) return data.categoriesAnswer(hotel);
  if (/caisses? (est |sont )?(ouverte|en cours)|qui (tient|est a) la caisse/.test(text)) return data.openCashAnswer(hotel);
  if (has(found, 'menage nettoyer nettoyage inspecter housekeeping')) return data.housekeepingAnswer();
  if (has(found, 'incident panne reparation maintenance')) return data.incidentsAnswer();
  if (/(prochaine|a venir|futur).*(reservation|arrivee)|(reservation|arrivee)s? (a venir|prochaine|prevue|attendue)|qui arrive/.test(text)) return data.upcomingAnswer(hotel);
  if (/(plus|mieux) vendu|meilleure?s? vente|top (vente|produit|article)|qu est ce qui se vend/.test(text)) return data.topProductsAnswer(span, hotel);
  if (/modes? de (paiement|reglement)|paiements? par|par mode|mobile money|espece|carte bancaire/.test(text)) return data.paymentMethodsAnswer(span, hotel);
  if (/nouveaux clients|combien de clients (ai|avons|enregistre|au total)|nombre de clients/.test(text)) return data.clientsCountAnswer(span, hotel);
  if (/\b(prix|tarif|carte|menu|article|produit)s?\b|combien (coute|reste)|stock (de|du|d) /.test(text) && !/chambre|nuit|sieste/.test(text) && !has(found, 'alerte rupture')) {
    const products = await data.productsAnswer(found, hotel);
    if (products) return products;
  }

  if (asksRanking(asked)) {
    const figures = await overview(span) as OwnerFigures & { receptionistPerformance: { staff: PerformanceRow[] } };
    return rankingAnswer(figures.receptionistPerformance.staff, span.label);
  }
  if (asksAboutStaff(asked)) return staffAnswer(asked, await staffList());

  const topic = detectTopic(asked);
  if (asksAboutGuests(asked) || !topic) {
    const guest = guestAnswer(asked, await roomBoard(), hotel.currency);
    if (guest) return guest;
  }

  // Un nom sans sujet : un membre de l'équipe, puis un client.
  if (!topic && !period) {
    const person = personAnswer(asked, await staffList());
    if (person) return person;
  }
  if (!topic || has(found, 'client solde dette doit')) {
    const client = await data.clientAnswer(found, hotel);
    if (client) return client;
  }

  if (topic || period) {
    const chosen: Topic = topic ?? 'summary';
    const figures = await overview(span);
    return answer(chosen, figures, span.label) + (chosen === 'summary' ? insights(figures) : '');
  }

  if (/^(c est quoi|c est qui|qu est ce|definition|definis|que signifie|que veut dire|explique|qui est|parle moi de)/.test(text)) return webSearch(question);

  const product = found.length ? await data.productsAnswer(found, hotel) : null;
  if (product) return product;

  const near = closest(question, examples);
  if (near.length) return `Je ne suis pas sûr d’avoir bien compris, ${firstName}. Vouliez-vous dire :\n\n${near.map((example) => `- « ${example} »`).join('\n')}`;
  return `Je n’ai pas bien compris, ${firstName}. Essayez avec des mots simples, par exemple :\n\n- « bilan du mois »\n- « qui me doit de l’argent ? »\n- « chambres libres »\n\nPour une question générale, activez le 🌐 (recherche internet).`;
}

export async function askAssistant(history: AssistantMessage[], user: { id: string; name: string }, web: boolean) {
  const question = history[history.length - 1].content.trim();
  if (web) return webSearch(question);
  return reply(question, history, user.id, user.name.split(/\s+/)[0] || user.name);
}
