import 'server-only';
import { db } from './db';
import { folioTotals, hotelDateKey, parseHotelDateTime } from './reception';
import { money, type Period } from '@/features/assistant/owner-assistant-domain';
import { has, matches, normalize } from '@/features/assistant/engine-text';

// Réponses de l'assistant qui lisent directement la base : ce que les tableaux de bord
// ne résument pas (carte, clients, réservations, ménage, incidents…).
// L'appelant a déjà vérifié que l'utilisateur est Propriétaire ou Super Administrateur.

export type Hotel = { name: string; currency: string; timezone: string; checkInTime: string | null; checkOutTime: string | null };

const bullets = (lines: string[]) => lines.map((line) => `- ${line}`).join('\n');
const day = (date: Date) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date);

/** Limites d'une période en instants, dans le fuseau de l'hôtel. */
function bounds(period: Period, hotel: Hotel) {
  const next = new Date(`${period.to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { gte: parseHotelDateTime(`${period.from}T00:00`, hotel.timezone), lt: parseHotelDateTime(`${next.toISOString().slice(0, 10)}T00:00`, hotel.timezone) };
}

export async function statusLine(userId: string) {
  const [notifications, conversations] = await Promise.all([
    db.notification.count({ where: { userId, readAt: null } }),
    db.chatParticipant.findMany({ where: { userId, status: 'ACCEPTED' }, select: { lastReadAt: true, conversation: { select: { messages: { where: { senderId: { not: userId } }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } } } } }),
  ]);
  const unread = conversations.filter((item) => item.conversation.messages[0] && (!item.lastReadAt || item.conversation.messages[0].createdAt > item.lastReadAt)).length;
  const parts = [
    notifications ? `${notifications} notification(s) non lue(s)` : '',
    unread ? `${unread} conversation(s) avec des messages non lus` : '',
  ].filter(Boolean);
  return parts.length ? `Vous avez ${parts.join(' et ')}.` : 'Aucune notification ni aucun message en attente.';
}

export async function hotelAnswer(hotel: Hotel) {
  const [rooms, categories, staff, products] = await Promise.all([
    db.room.count({ where: { active: true } }),
    db.roomCategory.count({ where: { active: true } }),
    db.user.count({ where: { active: true, platformAdmin: false } }),
    db.restaurantMenuItem.count({ where: { active: true, deletedAt: null } }),
  ]);
  return `**${hotel.name}**\n\n${bullets([
    `${rooms} chambre(s), ${categories} catégorie(s)`,
    `${products} article(s) à la carte du bar-restaurant`,
    `${staff} compte(s) du personnel actif(s)`,
    `Devise : ${hotel.currency} ; fuseau : ${hotel.timezone}`,
    hotel.checkInTime || hotel.checkOutTime ? `Arrivée à partir de ${hotel.checkInTime ?? 'heure non précisée'}, départ avant ${hotel.checkOutTime ?? 'heure non précisée'}` : 'Heures d’arrivée et de départ non renseignées',
  ])}`;
}

export async function categoriesAnswer(hotel: Hotel) {
  const categories = await db.roomCategory.findMany({ where: { active: true }, orderBy: { nightlyRate: 'asc' }, include: { _count: { select: { rooms: { where: { active: true } } } } } });
  if (!categories.length) return 'Aucune catégorie de chambre n’est enregistrée.';
  return `**Catégories de chambres**\n\n${bullets(categories.map((item) => `${item.name} : ${item._count.rooms} chambre(s), ${money(item.nightlyRate.toString(), hotel.currency)} la nuit${item.siestaRate ? `, ${money(item.siestaRate.toString(), hotel.currency)} la sieste` : ''}`))}`;
}

/** Prix et stock des articles cités dans la question, ou la carte si aucun n'est nommé. */
export async function productsAnswer(found: string[], hotel: Hotel) {
  const items = await db.restaurantMenuItem.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } });
  const generic = new Set('prix tarif carte menu article produit stock boisson plat combien cout vente bar restaurant'.split(' '));
  const wanted = found.filter((token) => token.length > 2 && !generic.has(token.replace(/s$/, '')));
  const scored = items
    .map((item) => ({ item, score: normalize(item.name).split(' ').filter((word) => word.length > 2 && wanted.some((token) => matches(token, word))).length }))
    .filter((entry) => entry.score > 0);
  const best = Math.max(0, ...scored.map((entry) => entry.score));
  const hits = scored.filter((entry) => entry.score === best).slice(0, 8);
  const describe = (item: (typeof items)[number]) => {
    const stock = item.stockQuantity === null ? '' : `, ${Number(item.stockQuantity)} ${item.stockUnit ?? 'unité(s)'} au dépôt ventes`;
    const reserve = item.mainStockQuantity === null ? '' : `, ${Number(item.mainStockQuantity)} au dépôt principal`;
    return `${item.name} : ${money(item.price.toString(), hotel.currency)}${item.purchasePrice ? ` (achat ${money(item.purchasePrice.toString(), hotel.currency)})` : ''}${stock}${reserve}${item.active ? '' : ', retiré de la vente'}`;
  };
  if (hits.length) return bullets(hits.map((entry) => describe(entry.item)));
  if (wanted.length && !has(found, 'carte menu article produit')) return null;
  const active = items.filter((item) => item.active);
  if (!active.length) return 'La carte est vide pour le moment.';
  return `**Carte du bar-restaurant** : ${active.length} article(s)\n\n${bullets(active.slice(0, 25).map(describe))}${active.length > 25 ? '\n\nDemandez-moi le prix d’un article précis, ou ouvrez la [Carte produits](/comptabilite/carte-produits).' : ''}`;
}

export async function topProductsAnswer(period: Period, hotel: Hotel) {
  const rows = await db.restaurantOrderLine.groupBy({
    by: ['name'],
    where: { order: { status: 'SERVED', createdAt: bounds(period, hotel) } },
    _sum: { quantity: true, lineTotal: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take: 8,
  });
  if (!rows.length) return `Aucune vente servie ${period.label}.`;
  return `**Articles les plus vendus ${period.label}**\n\n${rows.map((row, index) => `${index + 1}. ${row.name} : ${row._sum.quantity} vendu(s), ${money(row._sum.lineTotal?.toString() ?? 0, hotel.currency)}`).join('\n')}`;
}

export async function paymentMethodsAnswer(period: Period, hotel: Hotel) {
  const [methods, hotelPayments, barPayments] = await Promise.all([
    db.paymentMethod.findMany({ select: { id: true, name: true } }),
    db.payment.groupBy({ by: ['paymentMethodId'], where: { createdAt: bounds(period, hotel) }, _sum: { amount: true }, _count: { _all: true } }),
    db.restaurantPayment.groupBy({ by: ['paymentMethodId'], where: { confirmedAt: bounds(period, hotel) }, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  const names = new Map(methods.map((method) => [method.id, method.name]));
  const section = (title: string, rows: { paymentMethodId: string; _sum: { amount: { toString(): string } | null }; _count: { _all: number } }[]) => rows.length
    ? `**${title}**\n\n${bullets(rows.map((row) => `${names.get(row.paymentMethodId) ?? 'Autre'} : ${money(row._sum.amount?.toString() ?? 0, hotel.currency)} (${row._count._all} paiement(s))`))}`
    : '';
  return [section(`Réception, ${period.label}`, hotelPayments), section(`Bar-restaurant, ${period.label}`, barPayments)].filter(Boolean).join('\n\n')
    || `Aucun paiement ${period.label}.`;
}

export async function upcomingAnswer(hotel: Hotel) {
  const today = new Date(`${hotelDateKey(new Date(), hotel.timezone)}T00:00:00Z`);
  const reservations = await db.reservation.findMany({
    where: { status: { in: ['PENDING', 'CONFIRMED'] }, checkInDate: { gte: today } },
    orderBy: { checkInDate: 'asc' }, take: 12,
    include: { client: { select: { name: true } }, room: { select: { number: true } } },
  });
  if (!reservations.length) return 'Aucune réservation à venir.';
  return `**Prochaines arrivées**\n\n${bullets(reservations.map((item) => `${day(item.checkInDate)} : ${item.client.name}, ${item.room ? `chambre ${item.room.number}` : 'chambre à attribuer'}, départ le ${day(item.checkOutDate)}${item.status === 'PENDING' ? ' (en attente)' : ''}`))}`;
}

export async function housekeepingAnswer() {
  const [rooms, tasks] = await Promise.all([
    db.room.findMany({ where: { active: true, OR: [{ status: 'DIRTY' }, { housekeepingStatus: { not: 'CLEAN' } }] }, select: { number: true, housekeepingStatus: true }, orderBy: { number: 'asc' } }),
    db.housekeepingTask.findMany({ where: { status: { not: 'COMPLETED' } }, take: 12, orderBy: { createdAt: 'desc' }, include: { room: { select: { number: true } }, assignee: { select: { name: true } } } }),
  ]);
  if (!rooms.length && !tasks.length) return 'Toutes les chambres sont propres et aucune tâche de ménage n’est en cours.';
  const states = { CLEAN: 'à vérifier', TO_CLEAN: 'à nettoyer', IN_PROGRESS: 'en cours de ménage', TO_INSPECT: 'à inspecter', OUT_OF_SERVICE: 'hors service' };
  return [
    rooms.length ? `**Chambres à traiter**\n\n${bullets(rooms.slice(0, 20).map((room) => `${room.number} : ${states[room.housekeepingStatus]}`))}` : '',
    tasks.length ? `**Tâches ouvertes**\n\n${bullets(tasks.map((task) => `Chambre ${task.room.number} : ${task.title}${task.assignee ? `, ${task.assignee.name}` : ', non attribuée'}`))}` : '',
  ].filter(Boolean).join('\n\n');
}

export async function incidentsAnswer() {
  const incidents = await db.roomIncident.findMany({ where: { status: { not: 'RESOLVED' } }, take: 12, orderBy: { createdAt: 'desc' }, include: { room: { select: { number: true } } } });
  return incidents.length
    ? `**Incidents non résolus**\n\n${bullets(incidents.map((item) => `Chambre ${item.room.number} : ${item.title} (depuis le ${day(item.createdAt)})`))}`
    : 'Aucun incident de chambre en cours.';
}

export async function openCashAnswer(hotel: Hotel) {
  const sessions = await db.cashSession.findMany({ where: { status: 'OPEN' }, orderBy: { openedAt: 'asc' }, include: { user: { select: { name: true, role: { select: { name: true } } } } } });
  if (!sessions.length) return 'Aucune caisse n’est ouverte en ce moment.';
  const time = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: hotel.timezone });
  return `**Caisses ouvertes**\n\n${bullets(sessions.map((item) => `${item.user.name} (${item.user.role?.name ?? 'sans rôle'}), depuis le ${time.format(item.openedAt)}, fond ${money(item.openingAmount.toString(), hotel.currency)}`))}`;
}

/** Fiche des clients dont le nom figure dans la question, ou null. */
export async function clientAnswer(found: string[], hotel: Hotel) {
  const wanted = found.filter((token) => token.length > 2);
  if (!wanted.length) return null;
  const clients = await db.client.findMany({ select: { id: true, name: true } });
  const scored = clients
    .map((client) => ({ client, score: normalize(client.name).split(' ').filter((word) => word.length > 2 && wanted.includes(word)).length }))
    .filter((entry) => entry.score > 0);
  if (!scored.length) return null;
  const best = Math.max(...scored.map((entry) => entry.score));
  const hits = scored.filter((entry) => entry.score === best);
  if (hits.length > 4) return `${hits.length} clients correspondent : ${hits.slice(0, 8).map((entry) => entry.client.name).join(', ')}. Précisez le nom complet.`;
  const cards = await Promise.all(hits.map(async ({ client }) => {
    const [profile, direct] = await Promise.all([
      db.client.findUniqueOrThrow({ where: { id: client.id }, select: { name: true, phone: true, createdAt: true, reservations: { orderBy: { checkInDate: 'desc' }, select: { status: true, checkInDate: true, checkOutDate: true, room: { select: { number: true } }, folio: { select: { lines: { select: { amount: true } }, payments: { select: { amount: true } } } } } } } }),
      db.payment.aggregate({ where: { clientId: client.id, folioId: null, amount: { gt: 0 } }, _sum: { amount: true } }),
    ]);
    const totals = profile.reservations.flatMap((item) => (item.folio && item.status !== 'CANCELLED' ? [folioTotals(item.folio)] : []));
    const paid = totals.reduce((sum, item) => sum + Number(item.paid), Number(direct._sum.amount ?? 0));
    const due = totals.reduce((sum, item) => sum + Number(item.balance), 0);
    const last = profile.reservations[0];
    return `**${profile.name}**${profile.phone ? `, ${profile.phone}` : ''}\n\n${bullets([
      `${profile.reservations.filter((item) => item.status !== 'CANCELLED').length} séjour(s), client depuis le ${day(profile.createdAt)}`,
      last ? `Dernier : du ${day(last.checkInDate)} au ${day(last.checkOutDate)}${last.room ? `, chambre ${last.room.number}` : ''}` : 'Aucune réservation',
      `Déjà payé : ${money(paid, hotel.currency)}`,
      due > 0 ? `Reste à payer : **${money(due, hotel.currency)}**` : 'Aucun impayé',
    ])}`;
  }));
  return cards.join('\n\n');
}

export async function clientsCountAnswer(period: Period, hotel: Hotel) {
  const [total, created] = await Promise.all([db.client.count(), db.client.count({ where: { createdAt: bounds(period, hotel) } })]);
  return `Vous avez **${total}** client(s) enregistré(s), dont ${created} nouveau(x) ${period.label}.`;
}
