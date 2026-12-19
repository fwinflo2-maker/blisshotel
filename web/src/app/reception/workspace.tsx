'use client';

import { DateInput } from '@/components/date-input';
import { FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, ArrowLeftRight, BedDouble, Bell, CalendarDays, Check, CircleDollarSign,
  ClipboardList, CreditCard, DoorOpen, FileText, History, LogOut, Menu, Plus, Search, Utensils,
  ShieldAlert, UserRound, Users, Wallet, X,
} from 'lucide-react';
import { DashboardThemeToggle, useDashboardTheme } from '@/components/dashboard-theme';
import BusinessActivityExplorer from '@/components/business-activity-explorer';
import UserAvatar from '@/components/user-avatar';
import PriorPaymentForm, { type PriorPaymentInput } from './prior-payment-form';
import SalesAgentsPanel from '@/features/sales-agents/sales-agents-panel';
import GroupedCommissionForm, { type GroupedCommissionInput } from './grouped-commission-form';
import FolioCorrectionForm, { type FolioCorrectionInput } from './folio-correction-form';
import { priorPaymentPrefix } from '@/features/reception/prior-payment';
import IdScanCapture from '@/components/id-scan-capture';
import { CockpitBars, CockpitDonut } from '@/components/cockpit-charts';
import OperationsCenter from '@/features/workspace/operations-center';
import { useRouter } from 'next/navigation';
import { dateKeyInTimeZone, dateRangesOverlap, isRateOutsideRange, localDateTimeToUtc, nightsBetween, receptionistBonusEntitlement, REFERRAL_COMMISSION_XAF, siestaEndAt, timeRangesOverlap } from '@/features/reception/domain';
import { guardSessionUser } from '@/features/access/session-guard';
import ShiftReportPrintDialog from '@/features/shift-reports/shift-report-print-dialog';
import type { ShiftReport, ShiftReportCloseInput } from '@/features/shift-reports/types';
import { cashExpensePrefix } from '@/features/shift-reports/domain';
import './reception.css';
import './past-reservation.css';
import HistoricalReservationForm from '@/features/super-admin/historical-reservation-form';

type HotelConfiguration = { id: number; name: string; currency: string; timezone: string; checkInTime: string | null; checkOutTime: string | null; allowCheckoutWithBalance: boolean };
type Section = 'overview' | 'roomStatus' | 'operations' | 'reservations' | 'stays' | 'clients' | 'folios' | 'restaurantOrders' | 'planning' | 'salesAgents' | 'cash' | 'activity' | 'notifications' | 'profile';
type StatPeriod = 'day' | 'week' | 'month' | 'year';
type PaymentMethod = { id: string; code: string; name: string };
type RecentStayEvent = {
  id: string;
  reservationId: string;
  reference: string;
  client: string;
  room: string;
  at: string;
  day: 'today' | 'yesterday';
};
type Overview = {
  today: string;
  period: StatPeriod;
  arrivals: number;
  departures: number;
  pendingReservations: number;
  confirmedReservations: number;
  cancelledReservations: number;
  todayArrivals: { id: string; reference: string; status: string; client: { name: string }; room: { number: string } | null }[];
  todayDepartures: { id: string; reference: string; client: { name: string }; room: { number: string } | null; expectedCheckOutAt: string | null; stayType: 'SIESTA' | 'OVERNIGHT' }[];
  roomBoard: {
    vacant: { id: string; number: string; floor: string | null; state: string; priceMin: string; priceMax: string }[];
    occupied: { id: string; number: string; floor: string | null; occupant: string; departureToday: boolean; departureDate: string; price: string }[];
    departures: { id: string; number: string; floor: string | null; occupant: string; departureToday: boolean; departureDate: string; price: string }[];
    recentCheckIns: RecentStayEvent[];
    recentCheckOuts: RecentStayEvent[];
  };
  inHouse: number;
  rooms: { total: number; available: number; occupied: number; dirty: number; outOfService: number; reserved: number };
  stays: {
    siestas: number;
    overnights: number;
    expiring: number;
    overdueSiestas: number;
    siestasToInvoice: { folioId: string; reference: string; client: string; room: string }[];
    siestaAlerts: { id: string; reference: string; client: string; room: string; expectedCheckOutAt: string; overdue: boolean }[];
  };
  personalActivity: { clientsCreated: number; reservationsCreated: number; checkIns: number; checkOuts: number; payments: number; amountCollected: string };
  personalFinance: { bonusEarned: string; bonusPaid: string; bonusBalance: string; bonusTotalEarned: string; bonusTotalPaid: string; commissionsPaid: string; commissionCount: number; commissionsTotal: string; commissionTotalCount: number; expensesAmount: string; expensesCount: number };
  teamActivity: { id: string; action: string; actor: string; createdAt: string; targetId: string | null }[];
  pendingPayments: number;
  pendingAmount: string;
  unpaidFolios: { id: string; reference: string; clientName: string; roomNumber: string | null; invoiceNumber: string | null; restaurantAmount: string; balance: string }[];
  unpaidStays: { id: string; reference: string; clientName: string; roomNumber: string | null; invoiceNumber: string | null; balance: string }[];
  cashSession: { id: string; openingAmount: string; openedAt: string } | null;
  paymentMethods: PaymentMethod[];
  permissions: string[];
};
type Client = { id: string; name: string; phone: string | null; email: string | null; nationality?: string | null; address?: string | null; idType?: string | null; idNumber?: string | null; notes?: string | null; idDocumentName?: string | null; idDocumentUploadedAt?: string | null; idDocument?: { name: string; mime: string | null; size: number | null; uploadedAt: string | null; uploadedBy: string | null } | null; createdAt?: string; createdBy?: string | null; createdByName?: string | null; creator?: { name: string } | null; credit?: { total: string; payments: CreditPayment[] } | null; _count?: { reservations: number } };
type ActivityEvent = { id: string; action: string; result: string; targetId: string | null; details: unknown; createdAt: string; mine: boolean; actor: string };
type NotificationItem = { id: string; message: string; readAt: string | null; createdAt: string };
type FolioListItem = { id: string; status: string; paymentStatus: 'paid' | 'partial' | 'unpaid'; billed: string; paid: string; balance: string; paidAt: string | null; activityAt: string; invoice: { id: string; number: string; payerName: string | null; currency: string; totalAmount: string; issuedAt: string } | null; reservation: { id: string; reference: string; status: string; stayType: 'SIESTA' | 'OVERNIGHT'; createdByName: string | null; checkInDate: string; checkOutDate: string; client: { id: string; name: string; phone: string | null }; room: string | null } };
type RestaurantOrder = { id: string; number: string; source: 'ROOM_SERVICE' | 'RESTAURANT'; status: string; receptionReadAt: string | null; guestName: string; createdByName: string; notes: string | null; totalAmount: string; createdAt: string; room: { id: string; number: string } | null; reservation: { id: string; reference: string; checkInDate: string; checkOutDate: string; client: { name: string; phone: string | null } } | null; lines: { id: string; name: string; category: string; billingUnit: string; quantity: number; unitPrice: string; lineTotal: string }[] };
const restaurantOrderStatusLabels: Record<string, string> = {
  PENDING_RECEPTION: 'À confirmer par la réception',
  CONFIRMED: 'Ajoutée au folio',
  PREPARING: 'En préparation',
  READY: 'Prête',
  SERVED: 'Servie',
  REJECTED: 'Refusée',
};
type Reservation = {
  id: string;
  reference: string;
  status: string;
  stayType: 'SIESTA' | 'OVERNIGHT';
  client: Client;
  room: { id: string; number: string; category: string } | null;
  createdByName: string | null;
  createdAt: string;
  checkInDate: string;
  checkOutDate: string;
  plannedCheckInAt: string | null;
  plannedCheckOutAt: string | null;
  adults: number;
  children: number;
  nightlyRate: string;
  nightlyRateInput: string | null;
  rateReason: string | null;
  totalAmount: string;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  stay: { checkedInAt: string; checkInRecordedAt: string | null; expectedCheckOutAt: string | null; checkedOutAt: string | null; checkOutRecordedAt: string | null } | null;
  lateCheckoutDecisionRecorded?: boolean;
  folio: { id: string; billed: string; paid: string; balance: string; invoiceNumber: string | null } | null;
};
type LateCheckoutFormState = { decision: 'next_night' | 'extend' | 'fine_agreement'; amount: string; reason: string; checkOutDate: string };
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/** Première date de départ possible pour prolonger : après le départ prévu et après aujourd’hui. */
const firstExtensionDate = (checkOutDate: string, today: string) => dayAfter(checkOutDate > today ? checkOutDate : today);
type LateCheckoutInput = { decision: 'next_night' } | { decision: 'fine_agreement'; amount: string; reason: string };
type Room = {
  id: string;
  number: string;
  floor: string | null;
  status: 'AVAILABLE' | 'OCCUPIED' | 'DIRTY' | 'OUT_OF_SERVICE';
  currentGuest: string | null;
  restaurantBilled: number;
  folioBalance: number;
  housekeepingStatus: 'CLEAN' | 'TO_CLEAN' | 'IN_PROGRESS' | 'TO_INSPECT' | 'OUT_OF_SERVICE';
  technicalStatus: 'OPERATIONAL' | 'INTERVENTION_REQUIRED' | 'UNDER_MAINTENANCE' | 'OUT_OF_SERVICE';
  hasOpenHousekeepingTask: boolean;
  receptionistBlocked: boolean;
  unavailableReason: string | null;
  category: string;
  capacity: number | null;
  nightlyRateMin: string;
  nightlyRateMax: string;
  nightlyRate: string;
  siestaRateMin: string | null;
  siestaRateMax: string | null;
  breakfastPriceInput?: string | null;
  optionalMeal?: { code: 'BREAKFAST' | 'LUNCH'; name: string; price: string } | null;
  reservations: {
    id: string;
    reference: string;
    status: string;
    stayType: 'SIESTA' | 'OVERNIGHT';
    checkInDate: string;
    checkOutDate: string;
    plannedCheckInAt: string | null;
    plannedCheckOutAt: string | null;
    stay: { checkedInAt: string; expectedCheckOutAt: string | null; checkedOutAt: string | null } | null;
    client?: { name: string };
  }[];
};
type CreditPayment = { id: string; amount: string; method: string; methodCode: string; reference: string | null; description: string | null; createdAt: string };
type Folio = {
  id: string;
  status: string;
  reservation: { id: string; reference: string; status: string; stayType: 'SIESTA' | 'OVERNIGHT'; checkInDate: string; checkOutDate: string; client: Client; room: string | null };
  lines: { id: string; type: string; description: string; amount: string; createdAt: string }[];
  payments: (CreditPayment & { credit: boolean })[];
  clientCredit: { total: string; payments: CreditPayment[] };
  invoice: { id: string; number: string; payerName: string | null; cashierName: string | null; currency: string; totalAmount: string; issuedAt: string } | null;
  billed: string;
  paid: string;
  balance: string;
  paymentAmount: string;
};
type CashSession = {
  id: string;
  status: string;
  openingAmount: string;
  expectedCash: string;
  countedAmount: string | null;
  variance: string | null;
  openedAt: string;
  closedAt: string | null;
  transactions: { id: string; amount: string; method: string; methodId: string; methodCode: string; reference: string | null; description: string | null; createdAt: string; reservationReference: string | null; clientName: string | null; clientPhone: string | null; commissionRecipientName: string | null; commissionRecipientPhone: string | null }[];
  paymentsByMethod: { code: string; name: string; amount: string }[];
};
type Receipt = { hotel: string; client: string; reservation: string; invoiceNumber: string | null; amount: string; method: string; reference: string | null; date: string; balance: string | null };
type EditingReservation = { reservation: Reservation; mode: 'update' | 'extend' | 'occupants' | 'assign-room' };
type ReservationEditForm = {
  roomId: string;
  clientId: string;
  checkInDate: string;
  checkOutDate: string;
  agreedRate: string;
  rateReason: string;
  adults: number;
  children: number;
  stayType: 'SIESTA' | 'OVERNIGHT';
  checkInTime: string;
  includeBreakfast: boolean;
  breakfastDays: number;
  breakfastName: string;
  includeCommission: boolean;
  commissionPaid: boolean;
  commissionRecipientName: string;
  commissionRecipientPhone: string;
  fromSalesAgent: boolean;
  salesAgentName: string;
  salesAgentPhone: string;
  includeReceptionistBonus: boolean;
  receptionistBonusReason: string;
};
type ReservationEditDetails = Pick<ReservationEditForm, 'stayType' | 'checkInTime' | 'agreedRate' | 'rateReason' | 'includeBreakfast' | 'breakfastDays' | 'breakfastName' | 'includeReceptionistBonus' | 'receptionistBonusReason' | 'salesAgentName' | 'salesAgentPhone'> & {
  commission: { name: string; phone: string } | null;
};
const blankRegistrationFields = {
  stayType: 'OVERNIGHT' as const,
  checkInTime: '',
  includeBreakfast: false,
  breakfastDays: 1,
  breakfastName: 'Petit-déjeuner',
  includeCommission: false,
  commissionPaid: false,
  commissionRecipientName: '',
  commissionRecipientPhone: '',
  fromSalesAgent: false,
  salesAgentName: '',
  salesAgentPhone: '',
  includeReceptionistBonus: false,
  receptionistBonusReason: '',
};

const navigation: { id: Section; label: string; icon: typeof BedDouble }[] = [
  { id: 'overview', label: 'Vue d’ensemble', icon: Activity },
  { id: 'operations', label: 'Centre de pilotage', icon: ClipboardList },
  { id: 'reservations', label: 'Réservations', icon: CalendarDays },
  { id: 'stays', label: 'Réception / Séjours', icon: DoorOpen },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'folios', label: 'Factures', icon: FileText },
  { id: 'roomStatus', label: 'État des chambres', icon: BedDouble },
  { id: 'restaurantOrders', label: 'Commandes restaurant', icon: Utensils },
  { id: 'planning', label: 'Planning chambres', icon: BedDouble },
  { id: 'salesAgents', label: 'Commerciales', icon: Users },
  { id: 'cash', label: 'Ma caisse', icon: Wallet },
  { id: 'activity', label: 'Mes opérations', icon: History },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'Mon profil', icon: UserRound },
];

const permissionLabels: Record<string, string> = {
  'dashboard.view': 'Consulter le tableau de bord',
  'clients.create': 'Créer des fiches client',
  'clients.update': 'Modifier les fiches client',
  'clients.view': 'Consulter les clients',
  'folios.manage': 'Gérer les folios',
  'folios.view': 'Consulter les folios',
  'invoices.create': 'Créer des factures',
  'invoices.view': 'Consulter les factures',
  'payments.collect': 'Enregistrer les paiements',
  'payments.view': 'Consulter les paiements',
  'reservations.cancel': 'Annuler les réservations',
  'reservations.confirm': 'Confirmer les réservations',
  'reservations.create': 'Créer des réservations',
  'reservations.update': 'Modifier les réservations',
  'reservations.view': 'Consulter les réservations',
  'restaurant.folio.transfer': 'Transférer les commandes restaurant aux folios',
  'rooms.view': 'Consulter les chambres',
  'shift_reports.view': 'Consulter les rapports de service',
  'stays.checkin': 'Enregistrer les arrivées',
  'stays.checkout': 'Enregistrer les départs',
  'stays.extend': 'Prolonger les séjours',
  'stays.view': 'Consulter les séjours',
  'cash_sessions.close_own': 'Clôturer ma session de caisse',
  'cash_sessions.open_own': 'Ouvrir ma session de caisse',
  'cash_sessions.view_own': 'Consulter ma session de caisse',
};

function permissionLabel(code: string) {
  return permissionLabels[code] ?? code.replaceAll('.', ' ').replaceAll('_', ' ');
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const body = await response.text();
  let data: ({ error?: string } & T) | null = null;
  if (body) {
    try {
      data = JSON.parse(body) as { error?: string } & T;
    } catch {
      if (response.ok) throw new Error('Le serveur a renvoyé une réponse invalide.');
    }
  }
  if (!response.ok) throw new Error(data?.error ?? `La requête a échoué (HTTP ${response.status}).`);
  if (!data) throw new Error('Le serveur a renvoyé une réponse vide.');
  return data;
}

function formatMoney(value: string | number, _currency: string) {
  void _currency;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF' }).format(Number(value));
}

function formatInputMoney(value: string | number, currency: string) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(Number(value));
}

function roomNightlyRateLabel(room: Room, currency: string) {
  const minimum = Number(room.nightlyRateMin);
  const maximum = Number(room.nightlyRateMax);
  return minimum === maximum
    ? `${formatInputMoney(room.nightlyRateMin, currency)} / nuit`
    : `${formatInputMoney(room.nightlyRateMin, currency)} – ${formatInputMoney(room.nightlyRateMax, currency)} / nuit`;
}

function formatDate(value: string) {
  const date = value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value);
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date);
}

function formatDateTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
}

function paymentMethodNames(payments: Folio['payments']) {
  return [...new Set(payments.map((payment) => payment.method))];
}

function addDays(value: string, count: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const count = Math.min(62, Math.ceil((end - start) / 86_400_000));
  return Array.from({ length: count }, (_, index) => addDays(from, index));
}

function reservationBillingLocked(reservation: Reservation) {
  void reservation; // Plus de verrou : une facture ou un paiement n’empêche plus la modification.
  return false;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    PENDING: 'À confirmer',
    CONFIRMED: 'Confirmée',
    CANCELLED: 'Annulée',
    CHECKED_IN: 'En séjour',
    CHECKED_OUT: 'Terminée',
    AVAILABLE: 'Disponible',
    OCCUPIED: 'Occupée',
    DIRTY: 'À rendre disponible',
    OUT_OF_SERVICE: 'Hors service',
    OPEN: 'Ouverte',
    CLOSED: 'Clôturée',
    UNPAID: 'À encaisser',
  };
  return labels[status] ?? status;
}

function roomAvailabilityLabel(room: Pick<Room, 'status' | 'unavailableReason' | 'currentGuest'>) {
  const reason = room.unavailableReason ? ` · Motif : ${room.unavailableReason}` : '';
  if (room.status === 'OUT_OF_SERVICE') return `Hors service · indisponible${reason}`;
  if (room.status === 'OCCUPIED') return `Occupée${room.currentGuest ? ` par ${room.currentGuest}` : ''} · indisponible`;
  return statusLabel(room.status);
}

function StatusBadge({ value }: { value: string }) {
  return <span className={`reception-status status-${value.toLowerCase()}`}>{statusLabel(value)}</span>;
}

function capitalizeClientName(name: string) {
  return name
    .toLocaleLowerCase('fr-FR')
    .replace(/(^|[\s'\u2019-])(\p{L})/gu, (match, separator: string, initial: string) => (
      `${separator}${initial.toLocaleUpperCase('fr-FR')}`
    ));
}

export default function ReceptionWorkspace({ name, configuration, account }: { name: string; configuration: HotelConfiguration; account: { id: string; email: string; role: string; activeFrom: string | null; createdAt: string } }) {
  const router = useRouter();
  const { theme, toggleTheme } = useDashboardTheme();
  // Déclaré avant tout chargement pour que le premier appel soit déjà protégé.
  useEffect(() => guardSessionUser(account.id), [account.id]);
  const [section, setSection] = useState<Section>('overview');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [busy, setBusy] = useState(true);
  const [showTransitionOverlay, setShowTransitionOverlay] = useState(false);
  const [busyMessage, setBusyMessage] = useState('Chargement de votre espace…');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [statPeriod, setStatPeriod] = useState<StatPeriod>('day');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [reservationFilter, setReservationFilter] = useState({ status: '', period: 'all' });
  const [stays, setStays] = useState<Reservation[]>([]);
  const [folioList, setFolioList] = useState<FolioListItem[]>([]);
  const [restaurantOrders, setRestaurantOrders] = useState<RestaurantOrder[]>([]);
  const [restaurantOrderUnreadCount, setRestaurantOrderUnreadCount] = useState(0);
  const restaurantOrderUnreadCountRef = useRef<number | null>(null);
  const [folioFilter, setFolioFilter] = useState('all');
  const [folioPeriod, setFolioPeriod] = useState<'all' | StatPeriod>('all');
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [activityFilters, setActivityFilters] = useState({ scope: 'all', period: 'week' });
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [moveTarget, setMoveTarget] = useState<Reservation | null>(null);
  const [moveRoomId, setMoveRoomId] = useState('');
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [clientEditForm, setClientEditForm] = useState({ name: '', phone: '', email: '', nationality: '', address: '', idType: '', idNumber: '', notes: '' });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '' });
  const [reservationHistory, setReservationHistory] = useState<{ reservation: Reservation; events: ActivityEvent[] } | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [showPast, setShowPast] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [selectedFolio, setSelectedFolio] = useState<Folio | null>(null);
  const [folioOpeningId, setFolioOpeningId] = useState<string | null>(null);
  const folioDetailsRef = useRef<HTMLDivElement>(null);
  const [invoicePayerName, setInvoicePayerName] = useState('');
  const [clientDetail, setClientDetail] = useState<{ client: Client; reservations: Record<string, unknown>[] } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [shiftReports, setShiftReports] = useState<ShiftReport[]>([]);
  const [selectedShiftReport, setSelectedShiftReport] = useState<ShiftReport | null>(null);
  const [shiftType, setShiftType] = useState<ShiftReport['shiftType']>('DAY');
  const [incidentNotes, setIncidentNotes] = useState('');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [invoicePrintOpen, setInvoicePrintOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [clientSearch, setClientSearch] = useState('');
  const [clientForm, setClientForm] = useState({ name: '', phone: '', email: '', nationality: '', address: '', idType: '', idNumber: '', notes: '' });
  const [clientIdScan, setClientIdScan] = useState<File | null>(null);
  const [clientEditIdScan, setClientEditIdScan] = useState<File | null>(null);
  const [reservationForm, setReservationForm] = useState({
    clientId: '',
    roomId: '',
    checkInDate: '',
    checkOutDate: '',
    checkInTime: configuration.checkInTime ?? '',
    stayType: 'OVERNIGHT' as 'SIESTA' | 'OVERNIGHT',
    agreedRate: '',
    rateReason: '',
    includeBreakfast: false,
    breakfastDays: 1,
    includeCommission: false,
    includeReceptionistBonus: false,
    receptionistBonusReason: '',
    commissionRecipientName: '',
    commissionRecipientPhone: '',
    fromSalesAgent: false,
    salesAgentName: '',
    salesAgentPhone: '',
    breakfastName: 'Petit-déjeuner',
    adults: 1,
    children: 0,
  });
  const [planner, setPlanner] = useState({ from: '', to: '' });
  const [editingReservation, setEditingReservation] = useState<EditingReservation | null>(null);
  const [commissionTarget, setCommissionTarget] = useState<Reservation | null>(null);
  const [lateCheckoutTarget, setLateCheckoutTarget] = useState<Reservation | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState<Reservation | null>(null);
  const [lateCheckoutForm, setLateCheckoutForm] = useState<LateCheckoutFormState>({
    decision: 'next_night',
    amount: '',
    reason: '', checkOutDate: '',
  });
  const [reservationEditForm, setReservationEditForm] = useState<ReservationEditForm>({
    roomId: '',
    clientId: '',
    checkInDate: '',
    checkOutDate: '',
    agreedRate: '',
    rateReason: '',
    adults: 1,
    children: 0,
    ...blankRegistrationFields,
  });
  const [openingAmount, setOpeningAmount] = useState('0.00');
  const [countedAmount, setCountedAmount] = useState('');
  const [serviceForm, setServiceForm] = useState({ description: '', amount: '' });
  const [paymentForm, setPaymentForm] = useState({ paymentMethodId: '', amount: '', reference: '' });
  const [allocatingCredit, setAllocatingCredit] = useState(false);
  const globalSearchRef = useRef<HTMLInputElement>(null);
  const backgroundRefreshInProgress = useRef(false);

  const title = navigation.find((item) => item.id === section)?.label ?? 'Réception';
  const roomAvailability = useMemo(() => {
    if (!reservationForm.checkInDate) return { rooms: [] as Room[], error: null as string | null };
    let startAt: Date;
    let endAt: Date;
    let checkoutDate = reservationForm.checkOutDate;
    try {
      if (reservationForm.stayType === 'SIESTA') {
        if (!reservationForm.checkInTime) return { rooms: [] as Room[], error: null as string | null };
        startAt = localDateTimeToUtc(`${reservationForm.checkInDate}T${reservationForm.checkInTime}`, configuration.timezone);
        endAt = siestaEndAt(startAt);
        checkoutDate = dateKeyInTimeZone(endAt, configuration.timezone);
        if (checkoutDate === reservationForm.checkInDate) checkoutDate = addDays(checkoutDate, 1);
      } else {
        if (!reservationForm.checkOutDate) {
          return { rooms: [] as Room[], error: null as string | null };
        }
        if (!configuration.checkOutTime) {
          return {
            rooms: [] as Room[],
            error: 'Configurez l’heure de départ de l’hôtel pour afficher les chambres disponibles.',
          };
        }
        startAt = localDateTimeToUtc(`${reservationForm.checkInDate}T${configuration.checkOutTime}`, configuration.timezone);
        endAt = localDateTimeToUtc(`${reservationForm.checkOutDate}T${configuration.checkOutTime}`, configuration.timezone);
      }
      if (endAt <= startAt) return { rooms: [] as Room[], error: 'L’heure de départ doit être postérieure à l’arrivée.' };
    } catch (reason) {
      if (reason instanceof RangeError) return { rooms: [] as Room[], error: reason.message };
      throw reason;
    }
    return {
      error: null,
      rooms: rooms.filter((room) => {
      if (room.hasOpenHousekeepingTask) return false;
      if (room.status === 'OUT_OF_SERVICE') return false;
      if (room.status === 'DIRTY' && reservationForm.checkInDate <= (overview?.today ?? '')) return false;
      if (room.housekeepingStatus !== 'CLEAN' && reservationForm.checkInDate <= (overview?.today ?? '')) return false;
      return !room.reservations.some((reservation) => {
        const existingStart = reservation.stay?.checkedInAt ?? reservation.plannedCheckInAt;
        const existingEnd = reservation.stay?.expectedCheckOutAt ?? reservation.plannedCheckOutAt;
        if (existingStart && existingEnd) {
          return timeRangesOverlap(startAt, endAt, new Date(existingStart), new Date(existingEnd));
        }
        return dateRangesOverlap(
          reservation.checkInDate,
          reservation.checkOutDate,
          reservationForm.checkInDate,
          checkoutDate,
        );
      });
      }),
    };
  }, [rooms, reservationForm, configuration.timezone, configuration.checkOutTime, overview?.today]);
  const availableRooms = roomAvailability.rooms;
  const roomsForEditor = editingReservation?.mode === 'assign-room'
    ? rooms.filter((room) => {
      const reservation = editingReservation.reservation;
      const today = overview?.today ?? reservation.checkInDate;
      if (room.hasOpenHousekeepingTask) return false;
      if (room.status === 'OUT_OF_SERVICE') return false;
      if (reservation.checkInDate <= today
        && (room.status !== 'AVAILABLE' || room.housekeepingStatus !== 'CLEAN')) return false;
      return !room.reservations.some((existing) => {
        if (existing.id === reservation.id) return false;
        const existingStart = existing.stay?.checkedInAt ?? existing.plannedCheckInAt;
        const existingEnd = existing.stay?.expectedCheckOutAt ?? existing.plannedCheckOutAt;
        if (reservation.plannedCheckInAt && reservation.plannedCheckOutAt && existingStart && existingEnd) {
          return timeRangesOverlap(
            new Date(reservation.plannedCheckInAt),
            new Date(reservation.plannedCheckOutAt),
            new Date(existingStart),
            new Date(existingEnd),
          );
        }
        return dateRangesOverlap(
          reservation.checkInDate,
          reservation.checkOutDate,
          existing.checkInDate,
          existing.checkOutDate,
        );
      });
    })
    : availableRooms;
  const loadOverview = useCallback(async () => {
    const data = await api<Overview>(`/api/reception/overview?period=${statPeriod}`);
    setOverview(data);
    setPlanner((current) => current.from
      ? current
      : { from: data.today, to: addDays(data.today, 7) });
    setPaymentForm((current) => {
      const paymentMethodId = current.paymentMethodId || data.paymentMethods[0]?.id || '';
      return paymentMethodId === current.paymentMethodId ? current : { ...current, paymentMethodId };
    });
  }, [statPeriod]);

  const loadNotifications = useCallback(async () => {
    const data = await api<{ notifications: NotificationItem[]; unreadCount: number }>('/api/reception/notifications');
    setNotifications(data.notifications);
    setUnreadCount(data.unreadCount);
  }, []);

  const loadReservations = useCallback(async (query = '', filters = { status: '', period: 'all' }) => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (filters.status) params.set('status', filters.status);
    if (filters.period && filters.period !== 'all') params.set('period', filters.period);
    const data = await api<{ reservations: Reservation[] }>(`/api/reception/reservations?${params}`);
    setReservations(data.reservations);
  }, []);

  const loadStays = useCallback(async () => {
    const data = await api<{ reservations: Reservation[] }>('/api/reception/reservations?period=inhouse');
    setStays(data.reservations);
  }, []);

  const loadFolioList = useCallback(async (status = 'all', period: 'all' | StatPeriod = 'all') => {
    const data = await api<{ folios: FolioListItem[] }>(`/api/reception/folios?status=${encodeURIComponent(status)}&period=${encodeURIComponent(period)}`);
    setFolioList(data.folios);
  }, []);

  const loadRestaurantOrders = useCallback(async () => {
    const data = await api<{ orders: RestaurantOrder[] }>('/api/restaurant/orders?roomOrders=true');
    setRestaurantOrders(data.orders);
  }, []);

  const loadRestaurantOrderUnreadCount = useCallback(async () => {
    const data = await api<{ unreadCount: number }>('/api/restaurant/orders?unreadCount=true', { cache: 'no-store' });
    const previousCount = restaurantOrderUnreadCountRef.current;
    restaurantOrderUnreadCountRef.current = data.unreadCount;
    setRestaurantOrderUnreadCount(data.unreadCount);
    if (previousCount !== null && previousCount !== data.unreadCount && section === 'restaurantOrders') {
      await loadRestaurantOrders();
    }
  }, [loadRestaurantOrders, section]);

  const loadActivity = useCallback(async (filters = { scope: 'all', period: 'week' }) => {
    const data = await api<{ events: ActivityEvent[] }>(`/api/reception/activity?scope=${filters.scope}&period=${filters.period}`);
    setActivity(data.events);
  }, []);

  const loadClients = useCallback(async (query = '') => {
    const params = new URLSearchParams(query ? { q: query } : {});
    const data = await api<{ clients: Client[] }>(`/api/reception/clients?${params}`);
    setClients(data.clients);
    setReservationForm((current) => ({
      ...current,
      clientId: current.clientId || data.clients[0]?.id || '',
    }));
  }, []);

  const loadRooms = useCallback(async (from = '', to = '') => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const data = await api<{ rooms: Room[] }>(`/api/reception/rooms?${params}`);
    setRooms(data.rooms);
  }, []);

  const loadCashSessions = useCallback(async () => {
    const data = await api<{ sessions: CashSession[] }>('/api/reception/cash-session');
    setCashSessions(data.sessions);
  }, []);

  const loadShiftReports = useCallback(async () => {
    const data = await api<{ reports: ShiftReport[] }>('/api/shift-reports?scope=own');
    setShiftReports(data.reports);
  }, []);

  const loadFolio = useCallback(async (folioId: string) => {
    const data = await api<{ folio: Folio }>(`/api/reception/folios/${encodeURIComponent(folioId)}`);
    setSelectedFolio(data.folio);
    setInvoicePayerName(data.folio.invoice?.payerName ?? data.folio.reservation.client.name);
    setPaymentForm((current) => current.amount ? current : { ...current, amount: data.folio.paymentAmount });
  }, []);

  async function openFolioFromList(folioId: string) {
    setFolioOpeningId(folioId);
    setError('');
    setNotice('');
    try {
      setPaymentForm((current) => ({ ...current, amount: '' }));
      await loadFolio(folioId);
      setNotice('Folio ouvert.');
      window.requestAnimationFrame(() => {
        folioDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        folioDetailsRef.current?.focus({ preventScroll: true });
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible d’ouvrir ce folio.');
    } finally {
      setFolioOpeningId(null);
    }
  }

  const loadSection = useCallback(async (showLoading = true) => {
    const selectedFolioId = selectedFolio?.id;
    if (showLoading) {
      setBusy(true);
      setBusyMessage(`Chargement de ${title.toLowerCase()}…`);
      setError('');
    }
    try {
      await loadNotifications().catch(() => undefined);
      if (section === 'overview' || section === 'roomStatus') await Promise.all([loadOverview(), loadRooms()]);
      if (section === 'reservations') {
        await Promise.all([loadReservations(search, reservationFilter), loadClients(), loadOverview()]);
      }
      if (section === 'stays') {
        await Promise.all([loadStays(), loadOverview()]);
      }
      if (section === 'clients') await loadClients(clientSearch);
      if (section === 'planning') {
        await Promise.all([loadRooms(planner.from, planner.to), loadOverview(), loadStays()]);
      }
      if (section === 'cash') await Promise.all([loadCashSessions(), loadOverview(), loadShiftReports(), loadClients()]);
      // Le solde de caisse (commissions déduites) s'affiche aussi sur le profil.
      if (section === 'profile') await loadCashSessions();
      if (section === 'folios') await Promise.all([loadFolioList(folioFilter, folioPeriod), loadOverview()]);
      if (section === 'restaurantOrders') await loadRestaurantOrders();
      if (section === 'activity') await loadActivity(activityFilters);
      if (section === 'folios' && selectedFolioId) await loadFolio(selectedFolioId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible de charger cette section.');
    } finally {
      if (showLoading) setBusy(false);
    }
  }, [section, search, clientSearch, planner.from, planner.to, selectedFolio?.id, reservationFilter, folioFilter, folioPeriod, activityFilters, loadOverview, loadReservations, loadClients, loadRooms, loadCashSessions, loadShiftReports, loadFolio, loadStays, loadFolioList, loadRestaurantOrders, loadActivity, loadNotifications, title]);

  useEffect(() => {
    // Keep the selected workspace section synchronized with persisted hotel data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSection();
  }, [loadSection]);

  useEffect(() => {
    const canReviewRestaurantOrders = overview?.permissions.includes('restaurant.folio.transfer') ?? false;
    if (!canReviewRestaurantOrders) return;
    let active = true;
    let inFlight = false;
    const refreshUnreadOrders = async () => {
      if (!active || document.visibilityState !== 'visible' || inFlight) return;
      inFlight = true;
      try {
        await loadRestaurantOrderUnreadCount();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Impossible de charger les notifications des commandes restaurant.');
      } finally {
        inFlight = false;
      }
    };
    void refreshUnreadOrders();
    const timer = window.setInterval(() => { void refreshUnreadOrders(); }, 2000);
    document.addEventListener('visibilitychange', refreshUnreadOrders);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshUnreadOrders);
    };
  }, [overview?.permissions, loadRestaurantOrderUnreadCount]);

  useEffect(() => {
    if (section !== 'restaurantOrders') return;
    const timer = window.setInterval(() => {
      void loadRestaurantOrders().catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Impossible de charger les commandes restaurant.');
      });
    }, 30000);
    return () => window.clearInterval(timer);
  }, [section, loadRestaurantOrders]);

  useEffect(() => {
    if (!showTransitionOverlay || busy) return;
    const timer = window.setTimeout(() => setShowTransitionOverlay(false), 350);
    return () => window.clearTimeout(timer);
  }, [showTransitionOverlay, busy]);

  useEffect(() => {
    if (busy) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || backgroundRefreshInProgress.current) return;
      backgroundRefreshInProgress.current = true;
      void loadSection(false).finally(() => { backgroundRefreshInProgress.current = false; });
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [busy, loadSection]);

  useEffect(() => {
    function focusReceptionSearch(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLElement
        && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (!typing && (event.key === '/' || (event.ctrlKey && event.key.toLowerCase() === 'k'))) {
        event.preventDefault();
        globalSearchRef.current?.focus();
      }
    }
    window.addEventListener('keydown', focusReceptionSearch);
    return () => window.removeEventListener('keydown', focusReceptionSearch);
  }, []);

  useEffect(() => {
    const editingDates = editingReservation?.mode === 'update' || editingReservation?.mode === 'assign-room';
    const from = editingDates
      ? reservationEditForm.checkInDate
      : section === 'reservations' ? reservationForm.checkInDate : '';
    const to = editingDates
      ? reservationEditForm.checkOutDate
      : section === 'reservations'
        ? reservationForm.stayType === 'SIESTA' && reservationForm.checkInDate
          ? addDays(reservationForm.checkInDate, 1)
          : reservationForm.checkOutDate
        : '';
    if (!from || !to) return;
    const timer = window.setTimeout(() => {
      void loadRooms(from, to).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Impossible de vérifier les disponibilités.');
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [section, reservationForm.checkInDate, reservationForm.checkOutDate, reservationForm.stayType, editingReservation?.mode, reservationEditForm.checkInDate, reservationEditForm.checkOutDate, loadRooms]);

  async function runAction(action: () => Promise<void>, success: string, loadingMessage = 'Traitement en cours…', showOverlay = false) {
    if (showOverlay) setShowTransitionOverlay(true);
    setBusy(true);
    setBusyMessage(loadingMessage);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      await loadSection();
      // Une réservation (commission versée), un règlement ou une dépense modifie le solde de caisse.
      await loadCashSessions().catch(() => undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'L’opération a échoué.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadIdDocument(clientId: string, file: File) {
    const body = new FormData();
    body.append('file', file);
    const response = await fetch(`/api/reception/clients/${encodeURIComponent(clientId)}/document`, { method: 'POST', body });
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(data.error ?? 'Le scan de la pièce d’identité n’a pas été enregistré.');
    }
  }

  async function submitClientCreation(formElement?: HTMLFormElement) {
    setError('');
    setNotice('');
    let possibleDuplicates: Pick<Client, 'id' | 'name' | 'phone' | 'email' | 'createdByName'>[];
    try {
      const data = await api<{ possibleDuplicates: Pick<Client, 'id' | 'name' | 'phone' | 'email' | 'createdByName'>[] }>('/api/reception/clients/check-duplicates', {
        method: 'POST',
        body: JSON.stringify(clientForm),
      });
      possibleDuplicates = data.possibleDuplicates;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'La vérification des doublons a échoué.');
      return;
    }
    const allowPossibleDuplicate = possibleDuplicates.length > 0;
    if (allowPossibleDuplicate) {
      const matches = possibleDuplicates
        .map((client) => `${client.name}${client.phone ? ` · ${client.phone}` : ''}${client.email ? ` · ${client.email}` : ''}`)
        .join('\n');
      if (!window.confirm(`Des fiches similaires existent déjà :\n${matches}\n\nCréer quand même une nouvelle fiche ?`)) {
        setNotice('Aucune fiche n’a été créée. Vous pouvez rechercher et réutiliser le client existant.');
        return;
      }
    }
    await runAction(async () => {
      const data = await api<{ client: Client }>('/api/reception/clients', {
        method: 'POST',
        body: JSON.stringify({ ...clientForm, allowPossibleDuplicate }),
      });
      if (clientIdScan) await uploadIdDocument(data.client.id, clientIdScan);
      setClientForm({ name: '', phone: '', email: '', nationality: '', address: '', idType: '', idNumber: '', notes: '' });
      setClientIdScan(null);
      formElement?.reset();
      setReservationForm((current) => ({ ...current, clientId: data.client.id }));
    }, clientIdScan ? 'Fiche client créée et scan de la pièce d’identité enregistré.' : 'Fiche client créée.', clientIdScan ? 'Enregistrement du client et téléversement du scan…' : 'Enregistrement du client…', Boolean(clientIdScan));
  }

  async function createClient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitClientCreation(event.currentTarget);
  }

  async function createClientFromReservation() {
    if (clientForm.name.trim().length < 2) {
      setError('Saisissez le nom complet du client (au moins 2 caractères).');
      return;
    }
    await submitClientCreation();
  }

  function beginClientEdit(client: Client) {
    setClientEditForm({
      name: client.name,
      phone: client.phone ?? '',
      email: client.email ?? '',
      nationality: client.nationality ?? '',
      address: client.address ?? '',
      idType: client.idType ?? '',
      idNumber: client.idNumber ?? '',
      notes: client.notes ?? '',
    });
    setClientEditIdScan(null);
    setEditingClient(client);
  }

  async function saveClientEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingClient) return;
    if (!window.confirm(`Modifier la fiche de ${editingClient.name} ? Le créateur d’origine reste enregistré de façon permanente.`)) return;
    await runAction(async () => {
      await api(`/api/reception/clients/${editingClient.id}`, { method: 'PATCH', body: JSON.stringify(clientEditForm) });
      if (clientEditIdScan) await uploadIdDocument(editingClient.id, clientEditIdScan);
      setClientEditIdScan(null);
      setEditingClient(null);
      setClientDetail(null);
    }, clientEditIdScan
      ? 'Fiche client modifiée et scan de la pièce d’identité enregistré ; création d’origine conservée.'
      : 'Fiche client modifiée ; création d’origine conservée et modification auditée.',
    clientEditIdScan ? 'Mise à jour de la fiche et téléversement du scan…' : 'Mise à jour de la fiche client…',
    Boolean(clientEditIdScan));
  }

  function beginMove(reservation: Reservation) {
    setMoveRoomId('');
    setError('');
    setMoveTarget(reservation);
    const today = overview?.today ?? reservation.checkInDate;
    void runAction(() => loadRooms(today, reservation.checkOutDate > today ? reservation.checkOutDate : addDays(today, 1)), 'Chambres actualisées pour le changement.');
  }

  async function submitMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!moveTarget || !moveRoomId) {
      setError('Choisissez la chambre de destination.');
      return;
    }
    if (!moveTarget.room) {
      setError('Cette réservation n’a pas encore de chambre.');
      return;
    }
    if (!window.confirm(`Transférer ${moveTarget.client.name} de la chambre ${moveTarget.room.number} vers la chambre ${rooms.find((room) => room.id === moveRoomId)?.number ?? ''} ?`)) return;
    await runAction(async () => {
      await api(`/api/reception/reservations/${moveTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'move', roomId: moveRoomId }),
      });
      setMoveTarget(null);
    }, 'Changement de chambre enregistré ; l’ancienne chambre est de nouveau disponible.');
  }

  async function markNotifications() {
    await runAction(async () => {
      await api('/api/reception/notifications', { method: 'POST', body: JSON.stringify({ all: true }) });
      await loadNotifications();
    }, 'Notifications marquées comme lues.');
  }

  async function markNotificationRead(id: string) {
    await runAction(async () => {
      await api('/api/reception/notifications', { method: 'POST', body: JSON.stringify({ id }) });
      await loadNotifications();
    }, 'Notification marquée comme lue.');
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!window.confirm('Modifier votre mot de passe ? Toutes vos sessions seront déconnectées.')) return;
    await runAction(async () => {
      await api('/api/reception/profile/password', { method: 'POST', body: JSON.stringify(passwordForm) });
      router.push('/connexion');
      router.refresh();
    }, 'Mot de passe modifié. Reconnectez-vous.');
  }

  async function openReservationHistory(reservation: Reservation) {
    setBusy(true);
    setBusyMessage('Chargement de l’historique…');
    setError('');
    try {
      const data = await api<{ events: ActivityEvent[] }>(`/api/reception/activity?targetId=${encodeURIComponent(reservation.id)}`);
      setReservationHistory({ reservation, events: data.events });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Historique indisponible.');
    } finally {
      setBusy(false);
    }
  }

  async function createReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hasRoom = Boolean(reservationForm.roomId);
    if (hasRoom && !availableRooms.some((room) => room.id === reservationForm.roomId)) {
      setError('Choisissez une chambre disponible sur la période demandée.');
      return;
    }
    await runAction(async () => {
      const { checkOutDate, checkInTime, roomId, agreedRate, ...reservation } = reservationForm;
      await api('/api/reception/reservations', {
        method: 'POST',
        body: JSON.stringify({
          ...reservation,
          breakfastDays: reservation.includeBreakfast
            ? Math.min(Math.max(reservation.breakfastDays, 1), Math.max(nightsBetween(reservationForm.checkInDate, reservationForm.checkOutDate), 1))
            : undefined,
          commissionRecipientName: reservation.includeCommission ? reservation.commissionRecipientName : undefined,
          commissionRecipientPhone: reservation.includeCommission ? reservation.commissionRecipientPhone : undefined,
          salesAgentName: reservation.fromSalesAgent ? reservation.salesAgentName : undefined,
          salesAgentPhone: reservation.fromSalesAgent ? reservation.salesAgentPhone : undefined,
          ...(hasRoom ? { roomId, agreedRate } : { agreedRate: '0' }),
          ...(reservationForm.stayType === 'OVERNIGHT' ? { checkOutDate } : {}),
          ...(reservationForm.stayType === 'SIESTA' && checkInTime ? { checkInTime } : {}),
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      setReservationForm((current) => ({ ...current, roomId: '', agreedRate: '', rateReason: '', includeBreakfast: false, breakfastDays: 1, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '', fromSalesAgent: false, salesAgentName: '', salesAgentPhone: '', breakfastName: 'Petit-déjeuner' }));
    }, hasRoom ? 'Réservation créée et folio initialisé.' : 'Réservation créée sans chambre ; tarif à définir à l’attribution.');
  }

  async function reservationAction(
    reservation: Reservation,
    action: 'confirm' | 'cancel' | 'check-in' | 'check-out',
    lateCheckout?: LateCheckoutInput,
    presenceVerified = false,
  ) {
    if (action === 'check-in' && !reservation.room) {
      setError('Attribuez une chambre avant le check-in.');
      return;
    }
    const expectedCheckOutAt = reservation.stay?.expectedCheckOutAt ?? reservation.plannedCheckOutAt;
    if (action === 'check-out'
      && !lateCheckout
      && !reservation.lateCheckoutDecisionRecorded
      && reservation.stayType === 'OVERNIGHT'
      && expectedCheckOutAt
      && Date.now() > Date.parse(expectedCheckOutAt)) {
      setLateCheckoutForm({ decision: 'next_night', amount: '', reason: '', checkOutDate: firstExtensionDate(reservation.checkOutDate, overview?.today ?? reservation.checkOutDate) });
      setLateCheckoutTarget(reservation);
      return;
    }
    const prompts = {
      'check-out': `Confirmer le check-out de ${reservation.client.name} ?`,
      confirm: `Confirmer la réservation ${reservation.reference} ?`,
      cancel: `Annuler ${reservation.reference} ? Cette action ne supprime pas l’historique.`,
      'check-in': `Confirmer le check-in de ${reservation.client.name} en chambre ${reservation.room!.number} ? Vérifiez sa pièce d’identité sur sa fiche client avant de poursuivre.`,
    };
    if (action === 'check-out' && reservation.stayType === 'SIESTA') {
      if (!presenceVerified) {
        setCheckoutTarget(reservation);
        return;
      }
    } else if (!lateCheckout && !window.confirm(prompts[action])) return;
    let requiresPayment = false;
    let requiresInvoice = false;
    await runAction(async () => {
      const send = (unpaidJustification?: string) => api<{ requiresPayment?: boolean; requiresInvoice?: boolean; requiresJustification?: boolean; balance?: string }>(`/api/reception/reservations/${reservation.id}/actions`, {
        method: 'POST',
        body: JSON.stringify({ action, ...(lateCheckout ? { lateCheckout } : {}), ...(presenceVerified ? { presenceVerified } : {}), ...(unpaidJustification ? { unpaidJustification } : {}) }),
      });
      let result = await send();
      if (result.requiresJustification) {
        const reason = window.prompt(`Il reste ${formatMoney(result.balance ?? '0', configuration.currency)} à encaisser. Le départ est possible, mais indiquez le justificatif (visible par l’administrateur et le propriétaire) :`)?.trim();
        if (!reason || reason.length < 5) throw new Error('Départ non enregistré : un justificatif (5 caractères minimum) est obligatoire quand le solde n’est pas soldé.');
        result = await send(reason);
      }
      requiresPayment = Boolean(result.requiresPayment);
      requiresInvoice = Boolean(result.requiresInvoice);
    },action === 'check-out' ? 'Départ enregistré ; la chambre est de nouveau disponible.' : 'Statut de la réservation mis à jour.');
    if (requiresPayment) {
      setNotice(requiresInvoice
        ? 'Décision enregistrée. Émettez la facture puis encaissez le solde avant de terminer le check-out.'
        : 'Supplément ajouté à la facture. Encaissez le solde avant de terminer le check-out.');
      if (reservation.folio) await openFolio(reservation);
    }
  }

  async function submitLateCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lateCheckoutTarget) return;
    if (lateCheckoutForm.decision === 'extend') {
      const stay = lateCheckoutTarget;
      setLateCheckoutTarget(null);
      let extended = false;
      await runAction(async () => {
        await api(`/api/reception/reservations/${stay.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'extend', checkOutDate: lateCheckoutForm.checkOutDate }),
        });
        extended = true;
        await loadNotifications();
      }, 'Séjour prolongé : la chambre est facturée et le client reste en place. Encaissez le solde.');
      if (extended && stay.folio) await openFolio(stay);
      return;
    }
    const lateCheckout: LateCheckoutInput = lateCheckoutForm.decision === 'next_night'
      ? { decision: 'next_night' }
      : {
        decision: 'fine_agreement',
        amount: lateCheckoutForm.amount,
        reason: lateCheckoutForm.reason,
      };
    const target = lateCheckoutTarget;
    setLateCheckoutTarget(null);
    await reservationAction(target, 'check-out', lateCheckout);
  }

  async function reactivateStay(reservationId: string, label: string) {
    if (!window.confirm(`Réactiver le séjour de ${label} ? Le client sera de nouveau en chambre et le départ sera annulé.`)) return;
    await runAction(async () => {
      await api(`/api/reception/reservations/${reservationId}/actions`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reactivate' }),
      });
    }, 'Séjour réactivé : le client est de nouveau en chambre.');
  }

  async function decideRestaurantOrder(order: RestaurantOrder, action: 'confirm' | 'reject') {
    if (action === 'reject' && !window.confirm(`Refuser la commande ${order.number} ? Elle ne sera pas ajoutée au folio.`)) return;
    if (action === 'confirm' && !window.confirm(`Confirmer ${order.number} pour la chambre ${order.room?.number ?? 'sans chambre'} ? ${formatMoney(order.totalAmount, configuration.currency)} sera ajoute au folio du sejour actif de cette chambre.`)) return;
    await runAction(async () => {
      await api(`/api/restaurant/orders/${encodeURIComponent(order.id)}/reception`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
    }, action === 'confirm' ? 'Commande confirmee et ajoutee au folio.' : 'Commande refusee ; aucun montant ne sera facture.');
  }

  async function markRestaurantOrderRead(order: RestaurantOrder) {
    await runAction(async () => {
      await api(`/api/restaurant/orders/${encodeURIComponent(order.id)}/reception`, { method: 'POST', body: JSON.stringify({ action: 'mark-read' }) });
      setRestaurantOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, receptionReadAt: new Date().toISOString() }
        : item));
    }, 'Commande marquée comme lue.');
  }

  async function beginReservationEdit(reservation: Reservation, mode: EditingReservation['mode']) {
    let details: ReservationEditDetails | null = null;
    setError('');
    if (mode === 'update') {
      setBusy(true);
      setBusyMessage('Ouverture de la réservation…');
      try {
        details = (await api<{ details: ReservationEditDetails }>(`/api/reception/reservations/${reservation.id}`)).details;
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Réservation indisponible.');
        return;
      } finally {
        setBusy(false);
      }
    }
    setReservationEditForm({
      ...blankRegistrationFields,
      roomId: reservation.room?.id ?? '',
      clientId: reservation.client.id,
      checkInDate: reservation.checkInDate,
      checkOutDate: reservation.checkOutDate,
      agreedRate: reservation.room ? reservation.nightlyRateInput ?? reservation.nightlyRate : '',
      rateReason: reservation.rateReason ?? '',
      adults: reservation.adults,
      children: reservation.children,
      ...(details ? {
        stayType: details.stayType,
        checkInTime: details.checkInTime,
        agreedRate: details.agreedRate,
        rateReason: details.rateReason,
        includeBreakfast: details.includeBreakfast,
        breakfastDays: details.breakfastDays,
        breakfastName: details.breakfastName,
        includeCommission: Boolean(details.commission),
        commissionPaid: Boolean(details.commission),
        commissionRecipientName: details.commission?.name ?? '',
        commissionRecipientPhone: details.commission?.phone ?? '',
        fromSalesAgent: Boolean(details.salesAgentName),
        salesAgentName: details.salesAgentName ?? '',
        salesAgentPhone: details.salesAgentPhone ?? '',
        includeReceptionistBonus: details.includeReceptionistBonus,
        receptionistBonusReason: details.receptionistBonusReason,
      } : {}),
    });
    setEditingReservation({ reservation, mode });
  }

  async function editReservationClient(reservation: Reservation) {
    setError('');
    try {
      beginClientEdit((await api<{ client: Client }>(`/api/reception/clients/${reservation.client.id}`)).client);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Fiche client indisponible.');
    }
  }

  async function saveReservationEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingReservation) return;
    const { reservation, mode } = editingReservation;
    const completed = mode === 'update' && reservation.status === 'CHECKED_OUT';
    if (mode === 'update' && reservationBillingLocked(reservation) && !completed) {
      if (reservationEditForm.commissionPaid) {
        setError('La commission de cette réservation a déjà été versée.');
        return;
      }
      if (reservationEditForm.fromSalesAgent || reservation.stayType !== 'OVERNIGHT' || !reservation.room) {
        setError('Cette réservation ne peut pas recevoir de commission en caisse.');
        return;
      }
      const recipientName = reservationEditForm.commissionRecipientName.trim();
      const recipientPhone = reservationEditForm.commissionRecipientPhone.trim();
      if (!reservationEditForm.includeCommission || recipientName.length < 2 || recipientPhone.length < 6) {
        setError('Avec une facture ou un paiement existant, cochez la commission et renseignez le nom et le téléphone du bénéficiaire.');
        return;
      }
      await runAction(async () => {
        await api(`/api/reception/reservations/${reservation.id}/commission`, { method: 'POST', body: JSON.stringify({ recipientName, recipientPhone }) });
        await loadCashSessions();
      }, 'Commission versée et déduite de votre caisse.');
      setEditingReservation(null);
      return;
    }
    const body = mode === 'assign-room'
      ? {
        action: 'update' as const,
        roomId: reservationEditForm.roomId,
        adults: reservationEditForm.adults,
        children: reservationEditForm.children,
        ...(reservationEditForm.agreedRate ? { agreedRate: reservationEditForm.agreedRate } : {}),
        rateReason: reservationEditForm.rateReason,
        ...(reservation.stayType === 'OVERNIGHT' ? {
          clientId: reservation.client.id,
          checkInDate: reservation.checkInDate,
          checkOutDate: reservation.checkOutDate,
        } : {}),
      }
      : mode === 'update'
        ? completed
          ? {
            action: mode,
            clientId: reservationEditForm.clientId,
            checkOutDate: reservationEditForm.checkOutDate,
            adults: reservationEditForm.adults,
            children: reservationEditForm.children,
            ...(reservationEditForm.agreedRate ? { agreedRate: reservationEditForm.agreedRate } : {}),
            rateReason: reservationEditForm.rateReason,
            salesAgentName: reservationEditForm.fromSalesAgent ? reservationEditForm.salesAgentName : '',
            salesAgentPhone: reservationEditForm.fromSalesAgent ? reservationEditForm.salesAgentPhone : '',
            ...(!reservationEditForm.commissionPaid ? { includeCommission: Boolean(reservationEditForm.includeCommission && reservationEditForm.roomId && reservationEditForm.stayType === 'OVERNIGHT') } : {}),
            ...(reservationEditForm.includeCommission && reservationEditForm.commissionRecipientName.trim().length >= 2 && reservationEditForm.commissionRecipientPhone.trim().length >= 6 && (reservationEditForm.commissionPaid || (reservationEditForm.roomId && reservationEditForm.stayType === 'OVERNIGHT')) ? {
              includeCommission: true,
              commissionRecipientName: reservationEditForm.commissionRecipientName,
              commissionRecipientPhone: reservationEditForm.commissionRecipientPhone,
            } : {}),
          }
          : {
          action: mode,
          clientId: reservationEditForm.clientId,
          stayType: reservationEditForm.stayType,
          checkInDate: reservationEditForm.checkInDate,
          ...(reservationEditForm.stayType === 'OVERNIGHT'
            ? { checkOutDate: reservationEditForm.checkOutDate }
            : { checkInTime: reservationEditForm.checkInTime }),
          adults: reservationEditForm.adults,
          children: reservationEditForm.children,
          rateReason: reservationEditForm.rateReason,
          ...(reservationEditForm.roomId ? {
            roomId: reservationEditForm.roomId,
            ...(reservationEditForm.agreedRate ? { agreedRate: reservationEditForm.agreedRate } : {}),
            ...(reservationEditForm.stayType === 'OVERNIGHT' ? {
              includeBreakfast: reservationEditForm.includeBreakfast,
              ...(reservationEditForm.includeBreakfast ? {
                breakfastDays: Math.min(Math.max(reservationEditForm.breakfastDays, 1), Math.max(nightsBetween(reservationEditForm.checkInDate, reservationEditForm.checkOutDate), 1)),
                breakfastName: reservationEditForm.breakfastName,
              } : {}),
              includeReceptionistBonus: reservationEditForm.includeReceptionistBonus,
              receptionistBonusReason: reservationEditForm.receptionistBonusReason,
            } : {}),
          } : {}),
          salesAgentName: reservationEditForm.fromSalesAgent ? reservationEditForm.salesAgentName : '',
          salesAgentPhone: reservationEditForm.fromSalesAgent ? reservationEditForm.salesAgentPhone : '',
          ...(!reservationEditForm.commissionPaid ? { includeCommission: Boolean(reservationEditForm.includeCommission && reservationEditForm.roomId && reservationEditForm.stayType === 'OVERNIGHT') } : {}),
          ...(reservationEditForm.includeCommission && reservationEditForm.commissionRecipientName.trim().length >= 2 && reservationEditForm.commissionRecipientPhone.trim().length >= 6 && (reservationEditForm.commissionPaid || (reservationEditForm.roomId && reservationEditForm.stayType === 'OVERNIGHT')) ? {
            includeCommission: true,
            commissionRecipientName: reservationEditForm.commissionRecipientName,
            commissionRecipientPhone: reservationEditForm.commissionRecipientPhone,
          } : {}),
        }
        : mode === 'extend'
          ? { action: mode, checkOutDate: reservationEditForm.checkOutDate }
          : { action: mode, adults: reservationEditForm.adults, children: reservationEditForm.children };
    await runAction(async () => {
      await api(`/api/reception/reservations/${reservation.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (mode === 'extend') await loadNotifications();
      setEditingReservation(null);
    }, mode === 'extend'
      ? 'Date de départ modifiée ; le folio est à jour.'
      : mode === 'occupants'
        ? 'Liste des occupants mise à jour.'
        : mode === 'assign-room'
          ? 'Chambre attribuée et tarif appliqué au folio.'
          : completed
            ? 'Réservation terminée corrigée ; la facture est à jour.'
            : 'Réservation modifiée.');
  }

  async function openFolio(reservation: Reservation) {
    if (!reservation.folio) {
      setError('Le folio de cette réservation est indisponible.');
      return;
    }
    setBusy(true);
    setBusyMessage('Ouverture du folio…');
    setError('');
    try {
      setPaymentForm((current) => ({ ...current, amount: '' }));
      await loadFolio(reservation.folio.id);
      navigate('folios');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible d’ouvrir le folio.');
    } finally {
      setBusy(false);
    }
  }

  async function addService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFolio) return;
    await runAction(async () => {
      await api(`/api/reception/folios/${selectedFolio.id}/lines`, {
        method: 'POST',
        body: JSON.stringify(serviceForm),
      });
      setServiceForm({ description: '', amount: '' });
    }, 'Prestation ajoutée au folio et auditée.');
  }

  async function issueInvoice() {
    if (!selectedFolio) return;
    const payerName = invoicePayerName.trim();
    if (payerName.length < 2) {
      setError('Saisissez le nom du payeur pour la facture.');
      return;
    }
    if (!window.confirm(`Émettre la facture au nom de ${payerName} pour le folio ${selectedFolio.reservation.reference} ?`)) return;
    await runAction(async () => {
      await api(`/api/reception/folios/${selectedFolio.id}/invoice`, {
        method: 'POST',
        body: JSON.stringify({ payerName }),
      });
    }, 'Facture créée. Elle est disponible au format A4 pour impression ou enregistrement PDF.');
  }

  async function collectPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFolio || !overview?.cashSession) {
      setError('Ouvrez votre session de caisse avant d’encaisser.');
      return;
    }
    if (!window.confirm(`Encaisser ${formatInputMoney(paymentForm.amount, configuration.currency)} pour ${selectedFolio.reservation.reference} ?`)) return;
    await runAction(async () => {
      const data = await api<{ payment: { amount: string; method: string; reference: string | null; createdAt: string }; invoiceNumber?: string | null; folioTotals?: { billed: string; paid: string; balance: string } | null }>('/api/reception/payments', {
        method: 'POST',
        body: JSON.stringify({
          folioId: selectedFolio.id,
          paymentMethodId: paymentForm.paymentMethodId,
          amount: paymentForm.amount,
          reference: paymentForm.reference,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      setReceipt({
        hotel: configuration.name,
        client: selectedFolio.reservation.client.name,
        reservation: selectedFolio.reservation.reference,
        invoiceNumber: data.invoiceNumber ?? null,
        amount: data.payment.amount,
        method: data.payment.method,
        reference: data.payment.reference,
        date: data.payment.createdAt,
        balance: data.folioTotals?.balance ?? null,
      });
      setPaymentForm((current) => ({ ...current, amount: '', reference: '' }));
      await Promise.all([loadCashSessions(), loadOverview()]);
    }, 'Paiement enregistré. Aucun paiement ne peut être modifié ou supprimé.');
  }

  async function allocateCredit() {
    if (!selectedFolio) return;
    if (!window.confirm(`Imputer l’avoir disponible du client sur le solde de ${selectedFolio.reservation.reference} ?`)) return;
    setAllocatingCredit(true);
    try {
      await runAction(async () => {
        await api(`/api/reception/folios/${selectedFolio.id}/credits`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
      }, 'Avoir client imputé sur le folio.');
    } finally {
      setAllocatingCredit(false);
    }
  }

  async function collectClientAdvance(client: Client, payload: { paymentMethodId: string; amount: string; reference: string }) {
    if (!window.confirm(`Encaisser un acompte de ${formatInputMoney(payload.amount, configuration.currency)} pour ${client.name} ?`)) return;
    await runAction(async () => {
      await api('/api/reception/payments', {
        method: 'POST',
        body: JSON.stringify({
          clientId: client.id,
          paymentMethodId: payload.paymentMethodId,
          amount: payload.amount,
          reference: payload.reference || undefined,
          description: 'Acompte client',
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      await openClientDetail(client);
    }, 'Acompte client encaissé. Il pourra être imputé sur une facture depuis le folio.');
  }

  async function correctFolio(input: FolioCorrectionInput, excess: number) {
    if (!selectedFolio) return false;
    if (!window.confirm(`Corriger le séjour ${selectedFolio.reservation.reference} ?${excess > 0 ? ` ${excess.toLocaleString('fr-FR')} FCFA sortiront de votre caisse.` : ''}`)) return false;
    let saved = false;
    await runAction(async () => {
      await api(`/api/reception/folios/${selectedFolio.id}/correction`, { method: 'POST', body: JSON.stringify(input) });
      saved = true;
      await loadCashSessions();
    }, 'Correction enregistrée. Le folio, la facture et la caisse sont à jour.');
    return saved;
  }

  async function payGroupedCommission(input: GroupedCommissionInput) {
    const total = input.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    if (!window.confirm(`Verser ${formatInputMoney(String(total), configuration.currency)} à ${input.recipientName} pour ${input.items.length} réservation(s) ?`)) return false;
    let saved = false;
    await runAction(async () => {
      await api('/api/reception/commissions', { method: 'POST', body: JSON.stringify(input) });
      saved = true;
      await loadCashSessions();
    }, 'Commission groupée versée et déduite de votre caisse.');
    return saved;
  }

  async function recordCashExpense(input: { description: string; amount: string; paymentMethodId: string }) {
    let saved = false;
    await runAction(async () => {
      await api('/api/reception/expenses', { method: 'POST', body: JSON.stringify(input) });
      saved = true;
      await loadCashSessions();
    }, 'Dépense enregistrée et déduite de votre caisse.');
    return saved;
  }

  async function updateCashExpense(id: string, input: { description: string; amount: string; paymentMethodId: string }) {
    let saved = false;
    await runAction(async () => {
      await api(`/api/reception/expenses/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
      saved = true;
      await loadCashSessions();
    }, 'Dépense modifiée. Le solde de votre caisse est à jour.');
    return saved;
  }

  async function deleteCashExpense(id: string) {
    if (!window.confirm('Retirer cette dépense ? Le montant sera remis dans votre caisse.')) return false;
    let saved = false;
    await runAction(async () => {
      await api(`/api/reception/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' });
      saved = true;
      await loadCashSessions();
    }, 'Dépense retirée. Le montant est remis dans votre caisse.');
    return saved;
  }

  async function collectPriorPayment(input: PriorPaymentInput) {
    if (!window.confirm(`Encaisser ${formatInputMoney(input.amount, configuration.currency)} de ${input.clientName} pour une réservation antérieure ?`)) return false;
    let saved = false;
    await runAction(async () => {
      await api('/api/reception/prior-payments', { method: 'POST', body: JSON.stringify(input) });
      saved = true;
    }, 'Montant encaissé dans votre caisse.');
    return saved;
  }

  function beginCommission(reservation: Reservation) {
    setError('');
    setCommissionTarget(reservation);
  }

  async function submitReservationCommission(input: { recipientName: string; recipientPhone: string }) {
    if (!commissionTarget) return false;
    const target = commissionTarget;
    if (!window.confirm(`Verser la commission de ${formatInputMoney(Number(REFERRAL_COMMISSION_XAF), configuration.currency)} à ${input.recipientName} pour ${target.reference} ?`)) return false;
    let saved = false;
    await runAction(async () => {
      await api(`/api/reception/reservations/${target.id}/commission`, { method: 'POST', body: JSON.stringify(input) });
      saved = true;
      await loadCashSessions();
    }, 'Commission versée et déduite de votre caisse.');
    return saved;
  }

  async function openCashSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(async () => {
      await api('/api/reception/cash-session', {
        method: 'POST',
        body: JSON.stringify({ openingAmount }),
      });
    }, 'Session de caisse ouverte pour votre compte.');
  }

  async function closeCashSession(session: CashSession, reportInput: ShiftReportCloseInput) {
    if (!window.confirm('Clôturer votre caisse et enregistrer le rapport de fin de service ?')) return;
    await runAction(async () => {
      const data = await api<{ report: ShiftReport }>('/api/reception/cash-session', {
        method: 'PATCH',
        body: JSON.stringify({ sessionId: session.id, countedAmount, ...reportInput }),
      });
      setCountedAmount('');
      setIncidentNotes('');
      setHandoverNotes('');
      setShiftReports((items) => [data.report, ...items.filter((report) => report.id !== data.report.id)]);
      setSelectedShiftReport(data.report);
    }, 'Caisse clôturée et rapport de service enregistré.');
  }

  async function openClientDetail(client: Client) {
    setBusy(true);
    setBusyMessage('Chargement de la fiche client…');
    setError('');
    try {
      const data = await api<{ client: Client & { reservations: Record<string, unknown>[] } }>(
        `/api/reception/clients/${client.id}`,
      );
      setClientDetail({ client: { ...client, ...data.client }, reservations: data.client.reservations });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossible d’ouvrir la fiche client.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('La déconnexion n’a pas abouti. Réessayez.');
      router.push('/connexion');
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'La déconnexion a échoué.');
    }
  }

  function navigate(next: Section) {
    if (next === section) {
      setMobileMenu(false);
      return;
    }
    setShowTransitionOverlay(true);
    setBusy(true);
    setBusyMessage(`Chargement de ${navigation.find((item) => item.id === next)?.label.toLowerCase() ?? 'la section'}…`);
    setSection(next);
    setMobileMenu(false);
    setNotice('');
    setError('');
  }

  return (
    <div className="reception-shell" data-theme={theme}>
      {showTransitionOverlay && <div className="route-loading-overlay" role="status" aria-live="polite">
        <div className="route-loading-card">
          <span className="route-loading-rings" aria-hidden="true" />
          <span>{busyMessage}</span>
        </div>
      </div>}
      {mobileMenu && <button className="reception-backdrop" onClick={() => setMobileMenu(false)} aria-label="Fermer la navigation" />}
      <aside className={`reception-sidebar${mobileMenu ? ' is-open' : ''}`}>
        <div className="reception-brand">
          <span className="reception-brand-mark"><BedDouble size={19} /></span>
          <span><strong>BLISS HÔTEL</strong><small>Réception</small></span>
          <button className="reception-icon-button reception-mobile-close" onClick={() => setMobileMenu(false)} aria-label="Fermer"><X size={18} /></button>
        </div>
        <nav className="reception-nav" aria-label="Navigation réception">
          <p>Opérations</p>
          {navigation.filter((item) => item.id !== 'restaurantOrders' || (overview?.permissions ?? []).includes('restaurant.folio.transfer')).map(({ id, label, icon: Icon }) => (
            <button key={id} className={`reception-nav-item${section === id ? ' is-active' : ''}`} onClick={() => navigate(id)}>
              <Icon size={17} /><span>{label}</span>
              {id === 'notifications' && unreadCount > 0 && <em className="reception-nav-badge">{unreadCount}</em>}
              {id === 'restaurantOrders' && restaurantOrderUnreadCount > 0 && <em className="reception-nav-badge">{restaurantOrderUnreadCount}</em>}
            </button>
          ))}
        </nav>
        <div className="reception-sidebar-foot">
          <div className="reception-profile"><UserAvatar userId="me" name={name} size={32} /><span><strong>{name}</strong><small>Réceptionniste</small></span></div>
          <button className="reception-logout" onClick={logout}><LogOut size={16} />Déconnexion</button>
        </div>
      </aside>

      <main className="reception-main">
        <header className="reception-topbar">
          <button className="reception-icon-button reception-menu-toggle" onClick={() => setMobileMenu(true)} aria-label="Ouvrir la navigation"><Menu size={19} /></button>
          <div className="reception-location"><span>BLISS HÔTEL</span><i>/</i><strong>{title}</strong></div>
          <form className="reception-global-search" onSubmit={(event) => { event.preventDefault(); navigate('reservations'); void runAction(() => loadReservations(search, reservationFilter), 'Recherche actualisée.'); }}>
            <Search size={16} /><input ref={globalSearchRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Client, téléphone, réservation, chambre…" aria-label="Rechercher dans les réservations" /><kbd>/</kbd><button aria-label="Rechercher"><Search size={15} /></button>
          </form>
          <div className="reception-hotel-name"><span>Hôtel</span><strong>{configuration.name}</strong></div>
          <DashboardThemeToggle theme={theme} onToggle={toggleTheme} />
        </header>

        <section className="reception-content">
          <div className="reception-heading">
            <div><p className="reception-eyebrow">Espace opérationnel</p><h1>{title}</h1><p>{configuration.name}{overview ? ` · ${formatDate(overview.today)}` : ''}</p></div>
            <span className={`reception-cash-indicator${overview?.cashSession ? ' is-open' : ''}`}><Wallet size={15} />{overview?.cashSession ? 'Caisse ouverte' : 'Caisse fermée'}</span>
          </div>
          {error && <div ref={(node) => node?.scrollIntoView({ block: 'nearest' })} className="reception-alert is-error" role="alert"><ShieldAlert size={17} />{error}</div>}
          {(overview?.permissions ?? []).includes('invoices.create') && overview?.stays.siestasToInvoice.map((item) => <div className="reception-alert is-error reception-invoice-due" role="alert" key={item.folioId}>
            <FileText size={17} />
            <span><strong>Facture obligatoire à émettre</strong> · chambre {item.room} · {item.client} ({item.reference}). La sieste est terminée.</span>
            <button type="button" className="reception-button primary" disabled={busy} onClick={() => { navigate('folios'); void openFolioFromList(item.folioId); }}>Émettre la facture</button>
          </div>)}
          {notice && <div className="reception-alert is-success" role="status"><Check size={16} />{notice}</div>}
          {busy && <div className="reception-loading" role="status" aria-live="polite">{busyMessage}</div>}

          <div className="reception-section-view" key={section}>
          {section === 'overview' && <OverviewSection data={overview} rooms={rooms} currency={configuration.currency} timezone={configuration.timezone} navigate={navigate} setFolioFilter={setFolioFilter} openFolio={(folioId) => { setFolioFilter('unpaid'); navigate('folios'); void openFolioFromList(folioId); }} period={statPeriod} setPeriod={(next) => { setStatPeriod(next); }} />}
          {section === 'roomStatus' && <RoomStatusSection board={overview?.roomBoard ?? null} currency={configuration.currency} timezone={configuration.timezone} canReactivate={(overview?.permissions ?? []).includes('stays.checkout')} onReactivate={(reservationId, label) => void reactivateStay(reservationId, label)} />}
          {section === 'operations' && <OperationsCenter name={name} roleCode="RECEPTIONIST" embedded hideRefresh />}
          {section === 'reservations' && <ReservationsSection
            editClient={(item) => void editReservationClient(item)}
            data={reservations}
            clients={clients}
            rooms={roomsForEditor}
            roomCatalog={rooms}
            availableRoomIds={new Set(availableRooms.map((room) => room.id))}
            availabilityError={roomAvailability.error}
            form={reservationForm}
            setForm={setReservationForm}
            newClientForm={clientForm}
            setNewClientForm={setClientForm}
            newClientScan={clientIdScan}
            setNewClientScan={setClientIdScan}
            createClient={createClientFromReservation}
            canCreateClient={(overview?.permissions ?? []).includes('clients.create')}
            permissions={overview?.permissions ?? []}
            search={search}
            setSearch={setSearch}
            submitSearch={(event) => { event.preventDefault(); void runAction(() => loadReservations(search, reservationFilter), 'Recherche actualisée.'); }}
            filters={reservationFilter}
            setFilters={(next) => { setReservationFilter(next); void runAction(() => loadReservations(search, next), 'Filtre appliqué.'); }}
            create={createReservation}
            confirm={(item) => void reservationAction(item, 'confirm')}
            cancel={(item) => void reservationAction(item, 'cancel')}
            checkIn={(item) => void reservationAction(item, 'check-in')}
            checkOut={(item) => void reservationAction(item, 'check-out')}
            edit={(item) => beginReservationEdit(item, 'update')}
            assignRoom={(item) => beginReservationEdit(item, 'assign-room')}
            extend={(item) => beginReservationEdit(item, 'extend')}
            occupants={(item) => beginReservationEdit(item, 'occupants')}
            openFolio={(item) => void openFolio(item)}
            payCommission={beginCommission}
            history={(item) => void openReservationHistory(item)}
            move={(item) => beginMove(item)}
            currency={configuration.currency}
            timezone={configuration.timezone}
            checkOutTime={configuration.checkOutTime}
            today={overview?.today}
          />}
          {section === 'reservations' && (overview?.permissions ?? []).includes('payments.collect') && <div className="reception-past">
            <button type="button" className="reception-button" aria-expanded={showPast} onClick={() => setShowPast((value) => !value)}>{showPast ? 'Fermer la réservation passée' : 'Saisir une réservation passée'}</button>
            {showPast && <HistoricalReservationForm selfService />}
          </div>}
          {section === 'reservations' && (overview?.permissions ?? []).includes('payments.collect') && <div className="reception-cash-page">
            {overview?.cashSession
              ? <PriorPaymentForm methods={overview.paymentMethods} currency={configuration.currency} submit={collectPriorPayment} />
              : <div className="reception-panel"><p className="reception-note">Pour encaisser une réservation antérieure, ouvrez d’abord votre caisse.</p><button type="button" className="reception-button primary" onClick={() => navigate('cash')}>Ouvrir ma caisse</button></div>}
          </div>}
          {section === 'stays' && <StaysSection
            modify={(item) => beginReservationEdit(item, 'update')}
            editClient={(item) => void editReservationClient(item)}
            overview={overview}
            stays={stays}
            permissions={overview?.permissions ?? []}
            currency={configuration.currency}
            timezone={configuration.timezone}
            checkOut={(item) => void reservationAction(item, 'check-out')}
            extend={(item) => beginReservationEdit(item, 'extend')}
            occupants={(item) => beginReservationEdit(item, 'occupants')}
            move={(item) => beginMove(item)}
            openFolio={(item) => void openFolio(item)}
            refresh={() => void runAction(async () => { await Promise.all([loadStays(), loadOverview()]); }, 'Réception actualisée.')}
            navigate={navigate}
          />}
          {section === 'clients' && <ClientsSection
            data={clients}
            form={clientForm}
            setForm={setClientForm}
            search={clientSearch}
            setSearch={setClientSearch}
            submitSearch={(event) => { event.preventDefault(); void runAction(() => loadClients(clientSearch), 'Recherche actualisée.'); }}
            create={createClient}
            idScan={clientIdScan}
            setIdScan={setClientIdScan}
            openDetail={(client) => void openClientDetail(client)}
            edit={(client) => beginClientEdit(client)}
            canEdit={(overview?.permissions ?? []).includes('clients.update')}
            canCreate={(overview?.permissions ?? []).includes('clients.create')}
            timezone={configuration.timezone}
          />}
          {section === 'folios' && <>
            <FolioListSection
              data={folioList}
              filter={folioFilter}
              setFilter={setFolioFilter}
              period={folioPeriod}
              setPeriod={setFolioPeriod}
              open={(folioId) => void openFolioFromList(folioId)}
              openingId={folioOpeningId}
              currency={configuration.currency}
              timezone={configuration.timezone}
            />
            <div ref={folioDetailsRef} id="reception-folio-detail" tabIndex={-1}>
            <FolioSection
              data={selectedFolio}
              payerName={invoicePayerName}
              setPayerName={setInvoicePayerName}
              currency={configuration.currency}
              timezone={configuration.timezone}
              methods={overview?.paymentMethods ?? []}
              cashOpen={Boolean(overview?.cashSession)}
              service={serviceForm}
              setService={setServiceForm}
              addService={addService}
              correct={(overview?.permissions ?? []).includes('invoices.create') ? correctFolio : null}
              issueInvoice={() => void issueInvoice()}
              printInvoice={() => setInvoicePrintOpen(true)}
              payment={paymentForm}
              setPayment={setPaymentForm}
              collect={collectPayment}
              allocateCredit={() => void allocateCredit()}
              allocatingCredit={allocatingCredit}
              openReservations={() => navigate('reservations')}
              openCash={() => navigate('cash')}
            />
            </div>
          </>}
          {section === 'restaurantOrders' && <section className="reception-panel reception-restaurant-orders">
            <div className="reception-panel-heading"><div><p>COMMANDES DES CLIENTS EN CHAMBRE</p><h2>Commandes restaurant</h2></div><Utensils size={18} /></div>
            {notifications.some((item) => item.message.startsWith('Consommation ')) && <div className="reception-restaurant-notifications">
              <div className="reception-restaurant-notifications-heading"><strong>Notifications restaurant</strong><span>Non lues : {notifications.filter((item) => item.message.startsWith('Consommation ') && !item.readAt).length}</span></div>
              {notifications.filter((item) => item.message.startsWith('Consommation ')).map((item) => <article className={item.readAt ? '' : 'is-unread'} key={item.id}>
                <div><p>{item.message}</p><time>{formatDateTime(item.createdAt, configuration.timezone)}</time></div>
                {!item.readAt && <button className="reception-button" onClick={() => void markNotificationRead(item.id)}>Marquer comme lue</button>}
              </article>)}
            </div>}
            {restaurantOrders.length ? <div className="reception-restaurant-order-list">{restaurantOrders.map((order) => <article className="reception-restaurant-order" key={order.id}>
              <header><div><strong>{order.number} · {order.room ? `Chambre ${order.room.number}` : 'Chambre à rattacher'}</strong><span>{order.reservation?.client.name ?? (order.room ? 'Client de la chambre' : order.guestName)} · {order.source === 'ROOM_SERVICE' ? 'Dans la chambre' : 'Au bar-restaurant'} · Par {order.createdByName} · {formatDateTime(order.createdAt, configuration.timezone)}</span><span className="reception-status">{restaurantOrderStatusLabels[order.status] ?? order.status}</span></div><b>{formatMoney(order.totalAmount, configuration.currency)}</b></header>
              <ul>{order.lines.map((line) => <li key={line.id}><span>{line.name}{line.billingUnit === 'ROOM_NIGHT' ? ` · ${line.quantity} nuitée(s)` : ` · × ${line.quantity}`}</span><strong>{formatMoney(line.lineTotal, configuration.currency)}</strong></li>)}</ul>
              <footer>
                <span>{order.status === 'PENDING_RECEPTION'
                  ? (order.reservation ? `Séjour ${order.reservation.reference} · ${formatMoney(order.totalAmount, configuration.currency)} à ajouter au folio.` : 'Aucun séjour actif n’était lié à cette commande lors de sa saisie. Elle ne peut pas être imputée sans risquer de facturer un autre client.')
                  : `Commande ${order.status === 'REJECTED' ? 'refusée' : 'enregistrée'} · ${formatMoney(order.totalAmount, configuration.currency)}${order.status === 'REJECTED' ? '' : ' au folio.'}`}
                </span>
                {order.status === 'PENDING_RECEPTION' && <div>
                  <button className="reception-button danger" onClick={() => void decideRestaurantOrder(order, 'reject')}>Refuser</button>
                  <button className="reception-button primary" disabled={!order.reservation} onClick={() => void decideRestaurantOrder(order, 'confirm')}>Valider et ajouter au folio</button>
                </div>}
              </footer>
              {!order.receptionReadAt && <button type="button" className="reception-button reception-order-read-button" onClick={() => void markRestaurantOrderRead(order)}>Marquer comme lue</button>}
            </article>)}</div> : <EmptyState text="Aucune commande de chambre enregistrée." />}
          </section>}
          {section === 'planning' && <PlanningSection
            data={rooms}
            currency={configuration.currency}
            from={planner.from}
            to={planner.to}
            setPlanner={setPlanner}
            canRelease={overview?.permissions.includes('rooms.release') ?? false}
            permissions={overview?.permissions ?? []}
            stays={stays}
            stayAction={(stay, action) => {
              if (action === 'folio') void openFolio(stay);
              else if (action === 'move') beginMove(stay);
              else if (action === 'occupants') beginReservationEdit(stay, 'occupants');
              else if (action === 'extend') beginReservationEdit(stay, 'extend');
              else void reservationAction(stay, 'check-out');
            }}
            busy={busy}
            makeAvailable={(room) => void runAction(async () => {
              const response = await fetch(`/api/reception/rooms/${encodeURIComponent(room.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'make-available' }),
              });
              const result = await response.json().catch(() => ({})) as { error?: string };
              if (!response.ok) throw new Error(result.error ?? 'Impossible de rendre cette chambre disponible.');
            }, `La chambre ${room.number} est maintenant disponible.`, `Mise à disposition de la chambre ${room.number}…`)}
            search={() => void runAction(() => loadRooms(planner.from, planner.to), 'Planning actualisé.')}
          />}
          {section === 'salesAgents' && <div className="reception-panel"><SalesAgentsPanel /></div>}
          {section === 'cash' && <CashSection
            sessions={cashSessions}
            current={overview?.cashSession ?? null}
            reports={shiftReports}
            openingAmount={openingAmount}
            setOpeningAmount={setOpeningAmount}
            countedAmount={countedAmount}
            setCountedAmount={setCountedAmount}
            shiftType={shiftType}
            setShiftType={setShiftType}
            recordExpense={recordCashExpense}
            updateExpense={updateCashExpense}
            deleteExpense={deleteCashExpense}
            incidentNotes={incidentNotes}
            setIncidentNotes={setIncidentNotes}
            handoverNotes={handoverNotes}
            setHandoverNotes={setHandoverNotes}
            paymentMethods={overview?.paymentMethods ?? []}
            collectPrior={(overview?.permissions ?? []).includes('payments.collect') ? collectPriorPayment : null}
            payCommission={(overview?.permissions ?? []).includes('payments.collect') ? payGroupedCommission : null}
            open={openCashSession}
            close={(session, report) => void closeCashSession(session, report)}
            viewReport={setSelectedShiftReport}
            currency={configuration.currency}
            timezone={configuration.timezone}
          />}
          {section === 'activity' && <ActivitySection
            data={activity}
            filters={activityFilters}
            setFilters={(next) => { setActivityFilters(next); void runAction(() => loadActivity(next), 'Historique actualisé.'); }}
            currency={configuration.currency}
            timezone={configuration.timezone}
          />}
          {section === 'notifications' && <NotificationsSection
            data={notifications}
            timezone={configuration.timezone}
            markRead={() => void markNotifications()}
          />}
          {section === 'profile' && <ProfileSection
            name={name}
            account={account}
            permissions={overview?.permissions ?? []}
            currency={configuration.currency}
            session={cashSessions.find((item) => item.status === 'OPEN') ?? null}
            passwordForm={passwordForm}
            setPasswordForm={setPasswordForm}
            changePassword={changePassword}
            logout={logout}
          />}
          </div>
        </section>
      </main>

      {lateCheckoutTarget && <LateCheckoutDialog
        reservation={lateCheckoutTarget}
        form={lateCheckoutForm}
        setForm={setLateCheckoutForm}
        currency={configuration.currency}
        today={overview?.today ?? lateCheckoutTarget.checkOutDate}
        canExtend={(overview?.permissions ?? []).includes('stays.extend')}
        close={() => setLateCheckoutTarget(null)}
        submit={submitLateCheckout}
      />}
      {checkoutTarget && <CheckoutDialog
        key={checkoutTarget.id}
        reservation={checkoutTarget}
        currency={configuration.currency}
        timezone={configuration.timezone}
        allowBalance={configuration.allowCheckoutWithBalance}
        close={() => setCheckoutTarget(null)}
        openFolio={() => { const target = checkoutTarget; setCheckoutTarget(null); void openFolio(target); }}
        confirm={() => { const target = checkoutTarget; setCheckoutTarget(null); void reservationAction(target, 'check-out', undefined, true); }}
      />}
      {editingReservation && <ReservationEditDialog
        data={editingReservation}
        form={reservationEditForm}
        setForm={setReservationEditForm}
        clients={clients}
        rooms={rooms}
        currency={configuration.currency}
        close={() => setEditingReservation(null)}
        submit={saveReservationEdit}
      />}
      {commissionTarget && <ReservationCommissionDialog
        reservation={commissionTarget}
        currency={configuration.currency}
        close={() => setCommissionTarget(null)}
        submit={submitReservationCommission}
      />}
      {clientDetail && <ClientDialog data={clientDetail} close={() => setClientDetail(null)} currency={configuration.currency} timezone={configuration.timezone} methods={overview?.paymentMethods ?? []} cashOpen={Boolean(overview?.cashSession)} canCollect={(overview?.permissions ?? []).includes('payments.collect')} onAdvance={(client, payload) => void collectClientAdvance(client, payload)} />}
      {receipt && <ReceiptDialog data={receipt} close={() => setReceipt(null)} currency={configuration.currency} timezone={configuration.timezone} />}
      {selectedShiftReport && <ShiftReportPrintDialog report={selectedShiftReport} hotel={configuration} allowCorrection={false} close={() => setSelectedShiftReport(null)} />}
      {invoicePrintOpen && selectedFolio?.invoice && <InvoicePrintDialog
        data={selectedFolio}
        hotelName={configuration.name}
        timezone={configuration.timezone}
        close={() => setInvoicePrintOpen(false)}
      />}
      {editingClient && <ClientEditDialog form={clientEditForm} setForm={setClientEditForm} client={editingClient} idScan={clientEditIdScan} setIdScan={setClientEditIdScan} close={() => setEditingClient(null)} submit={saveClientEdit} />}
      {moveTarget && <MoveRoomDialog
        reservation={moveTarget}
        rooms={rooms.filter((room) => !room.hasOpenHousekeepingTask && room.id !== moveTarget.room?.id && room.status === 'AVAILABLE' && room.housekeepingStatus === 'CLEAN' && !room.reservations.some((item) => dateRangesOverlap(item.checkInDate, item.checkOutDate, overview?.today ?? item.checkInDate, moveTarget.checkOutDate)))}
        value={moveRoomId}
        setValue={setMoveRoomId}
        close={() => setMoveTarget(null)}
        submit={submitMove}
      />}
      {reservationHistory && <HistoryDialog data={reservationHistory} timezone={configuration.timezone} close={() => setReservationHistory(null)} />}
    </div>
  );
}

function OverviewSection({ data, rooms, currency, timezone, navigate, setFolioFilter, openFolio, period, setPeriod }: { data: Overview | null; rooms: Room[]; currency: string; timezone: string; navigate: (section: Section) => void; setFolioFilter: (status: string) => void; openFolio: (folioId: string) => void; period: StatPeriod; setPeriod: (period: StatPeriod) => void }) {
  if (!data) return (
    <div className="reception-overview-loading" role="status" aria-label="Chargement des données de l’établissement">
      <div className="reception-metrics">
        {Array.from({ length: 5 }, (_, index) => <div className="reception-metric reception-skeleton-card" key={index}><span /><small /><strong /></div>)}
      </div>
      <div className="reception-overview-grid">
        {Array.from({ length: 3 }, (_, index) => <div className="reception-panel reception-skeleton-panel" key={index}><span /><strong /><div /></div>)}
      </div>
    </div>
  );
  const cards = [
    { title: 'Chambres (total)', value: data.rooms.total, icon: BedDouble, section: 'planning' as const },
    { title: 'Arrivées du jour', value: data.arrivals, icon: DoorOpen, section: 'stays' as const },
    { title: 'Départs du jour', value: data.departures, icon: LogOut, section: 'stays' as const },
    { title: 'Clients présents', value: data.inHouse, icon: Users, section: 'stays' as const },
    { title: 'À confirmer', value: data.pendingReservations, icon: CalendarDays, section: 'reservations' as const },
    { title: 'Confirmées', value: data.confirmedReservations, icon: Check, section: 'reservations' as const },
    { title: 'Annulées', value: data.cancelledReservations, icon: X, section: 'reservations' as const },
    { title: 'Siestes en cours', value: data.stays.siestas, icon: Activity, section: 'reservations' as const },
    { title: 'Nuitées en cours', value: data.stays.overnights, icon: BedDouble, section: 'reservations' as const },
    { title: 'Siestes à échéance', value: data.stays.expiring + data.stays.overdueSiestas, icon: ShieldAlert, section: 'reservations' as const },
    { title: 'Paiements en attente', value: data.pendingPayments, detail: formatMoney(data.pendingAmount, currency), icon: CircleDollarSign, section: 'folios' as const },
  ];
  const roomCards = [
    ['Disponibles', data.rooms.available, 'available'],
    ['Occupées', data.rooms.occupied, 'occupied'],
    ['À rendre disponibles', data.rooms.dirty, 'dirty'],
    ['Réservées aujourd’hui', data.rooms.reserved, 'reserved'],
  ] as const;
  const periodLabels: Record<StatPeriod, string> = { day: 'Jour', week: 'Semaine', month: 'Mois', year: 'Année' };
  return <>
    <div className="reception-period-filter" role="group" aria-label="Période des statistiques personnelles">
      <span>Période d’analyse (statistiques personnelles) :</span>
      {(Object.keys(periodLabels) as StatPeriod[]).map((value) => <button key={value} type="button" className={`reception-chip${period === value ? ' is-active' : ''}`} onClick={() => setPeriod(value)}>{periodLabels[value]}</button>)}
    </div>
    <div className="reception-metrics">{cards.map(({ title, value, detail, icon: Icon, section }) => <button key={title} className="reception-metric" onClick={() => navigate(section)}><span><Icon size={18} /></span><small>{title}</small><strong>{value.toLocaleString('fr-FR')}</strong>{detail && <em>{detail} à encaisser</em>}</button>)}</div>
    <div className="reception-chart-grid">
      <article className="reception-panel reception-chart-panel"><div className="reception-panel-heading"><div><p>INVENTAIRE · ÉTAT ACTUEL</p><h2>Répartition des chambres</h2></div><BedDouble size={18} /></div><CockpitDonut total={data.rooms.total} centerValue={`${data.rooms.occupied}/${data.rooms.total}`} centerLabel="occupées" segments={[
        { label: 'Occupées', value: data.rooms.occupied, color: '#5896d0' },
        { label: 'Disponibles', value: data.rooms.available, color: '#56a986' },
        { label: 'Autres états', value: Math.max(0, data.rooms.total - data.rooms.available - data.rooms.occupied), color: '#aab5c1' },
      ]} onSelect={() => navigate('planning')} /><p className="reception-chart-note">Sélectionnez une catégorie pour ouvrir le planning des chambres.</p></article>
      <article className="reception-panel reception-chart-panel"><div className="reception-panel-heading"><div><p>FLUX DU JOUR</p><h2>Arrivées & départs</h2></div><Activity size={18} /></div><CockpitBars rows={[{ label: 'Arrivées', value: data.arrivals, color: '#5896d0' }, { label: 'Départs', value: data.departures, color: '#c6a878' }]} /><p className="reception-chart-note">Comptage selon les dates d’arrivée et de départ prévues aujourd’hui.</p><button className="reception-link-button" onClick={() => navigate('stays')}>Ouvrir les opérations de séjour →</button></article>
    </div>
    <article className="reception-panel reception-room-board">
      <div className="reception-panel-heading"><div><p>ÉTAT DES CHAMBRES · SERVICE DU JOUR</p><h2>Chambres libres, occupées et à libérer</h2></div><BedDouble size={18} /></div>
      <div className="reception-room-board-grid">
        <section><strong className="is-vacant">Chambres vides · {data.roomBoard.vacant.length}</strong>{data.roomBoard.vacant.length ? <ul>{data.roomBoard.vacant.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.state}{room.floor ? ` · Étage ${room.floor}` : ''}</small><small>Tarif : {room.priceMin === room.priceMax ? formatMoney(room.priceMin, currency) : `${formatMoney(room.priceMin, currency)} – ${formatMoney(room.priceMax, currency)}`}</small></span></li>)}</ul> : <p>Aucune chambre vide.</p>}</section>
        <section><strong className="is-occupied">Chambres Occupées · {data.roomBoard.occupied.length}</strong>{data.roomBoard.occupied.length ? <ul>{data.roomBoard.occupied.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.occupant}</small><small>Départ prévu : {formatDate(room.departureDate)}</small><small>Tarif du séjour : {formatMoney(room.price, currency)}</small></span>{room.departureToday && <em>Départ aujourd’hui</em>}</li>)}</ul> : <p>Aucune chambre occupée.</p>}</section>
        <section><strong className="is-departure">À libérer avant 12 h · {data.roomBoard.departures.length}</strong>{data.roomBoard.departures.length ? <ul>{data.roomBoard.departures.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.occupant}</small><small>Tarif du séjour : {formatMoney(room.price, currency)}</small></span><em>Avant 12 h</em></li>)}</ul> : <p>Aucun départ prévu aujourd’hui.</p>}</section>
      </div>
    </article>
    <div className="reception-overview-grid">
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Statistiques globales de l’hôtel</p><h2>État des chambres</h2></div><BedDouble size={18} /></div><div className="reception-room-summary">{roomCards.map(([label, count, status]) => <div key={status}><span className={`reception-room-dot ${status}`} /><span>{label}</span><strong>{count}</strong></div>)}</div><button className="reception-link-button" onClick={() => navigate('planning')}>Ouvrir le planning chambres</button></article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Liste des chambres</p><h2>Chambres disponibles à l’affichage</h2></div><BedDouble size={18} /></div>{rooms.length ? <div className="reception-room-list">{rooms.slice(0, 12).map((room) => <button key={room.id} type="button" onClick={() => navigate('planning')}><strong>Ch. {room.number}</strong><small>{room.category} · {roomAvailabilityLabel(room)}</small></button>)}</div> : <p className="reception-note">Aucune chambre configurée ou accessible.</p>}<button className="reception-link-button" onClick={() => navigate('planning')}>Voir toutes les chambres</button></article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>BAR-RESTAURANT · À ENCAISSER</p><h2>Consommations sur facture chambre</h2></div><Utensils size={18} /></div>{data.unpaidFolios.filter((folio) => Number(folio.restaurantAmount) > 0).length ? <div className="reception-queue-columns"><div>{data.unpaidFolios.filter((folio) => Number(folio.restaurantAmount) > 0).map((folio) => <button key={folio.id} type="button" onClick={() => { setFolioFilter('unpaid'); navigate('folios'); }}><span><strong>{folio.clientName} · ch. {folio.roomNumber ?? '—'}</strong><small>{folio.invoiceNumber ? `Facture ${folio.invoiceNumber}` : `Séjour ${folio.reference} · facture à produire`} · Bar {formatMoney(folio.restaurantAmount, currency)}</small></span><StatusBadge value="UNPAID" /><strong>{formatMoney(folio.balance, currency)}</strong></button>)}</div></div> : <p className="reception-note">Aucune consommation Bar-Restaurant impayée en ce moment.</p>}<button className="reception-link-button" onClick={() => { setFolioFilter('unpaid'); navigate('folios'); }}>Ouvrir les factures et folios à encaisser</button></article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>SÉJOURS EN COURS · À ENCAISSER</p><h2>Clients check-in sans paiement</h2></div><Users size={18} /></div>{data.unpaidStays.length ? <div className="reception-queue-columns"><div>{data.unpaidStays.map((folio) => <button key={folio.id} type="button" onClick={() => openFolio(folio.id)}><span><strong>{folio.clientName} · ch. {folio.roomNumber ?? '—'}</strong><small>{folio.invoiceNumber ? `Facture ${folio.invoiceNumber}` : `Séjour ${folio.reference} · facture à produire`} · visible par toute la réception</small></span><StatusBadge value="UNPAID" /><strong>{formatMoney(folio.balance, currency)}</strong></button>)}</div></div> : <p className="reception-note">Aucun client hébergé avec un solde impayé.</p>}<p className="reception-note">Tout réceptionniste peut encaisser le solde de ces clients, quel que soit le compte qui a enregistré le séjour.</p></article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Ma caisse</p><h2>{data.cashSession ? 'Session ouverte' : 'Aucune session ouverte'}</h2></div><Wallet size={18} /></div>{data.cashSession ? <><div className="reception-cash-summary"><span>Fonds initial</span><strong>{formatMoney(data.cashSession.openingAmount, currency)}</strong></div><p className="reception-note">Les paiements nécessitent une session personnelle ouverte.</p></> : <p className="reception-note">Ouvrez votre session pour encaisser. Les mouvements resteront rattachés à votre compte.</p>}<button className="reception-button primary" onClick={() => navigate('cash')}>{data.cashSession ? 'Consulter ma caisse' : 'Ouvrir ma caisse'}</button></article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>File d’arrivée</p><h2>Arrivées et départs du jour</h2></div><CalendarDays size={18} /></div><div className="reception-queue-columns"><div><strong>Arrivées</strong>{data.todayArrivals.length ? data.todayArrivals.map((item) => <button key={item.id} onClick={() => navigate('reservations')}><span>{item.client.name}<small>{item.reference} · {item.room ? `ch. ${item.room.number}` : 'chambre à attribuer'}</small></span><StatusBadge value={item.status} /></button>) : <small>Aucune arrivée prévue.</small>}</div><div><strong>Départs</strong>{data.todayDepartures.length ? data.todayDepartures.map((item) => <button key={item.id} onClick={() => navigate('reservations')}><span>{item.client.name}<small>{item.reference} · {item.room ? `ch. ${item.room.number}` : 'chambre à attribuer'}</small></span><StatusBadge value="CHECKED_IN" /></button>) : <small>Aucun départ prévu.</small>}</div></div></article>
    </div>
    <div className="reception-overview-grid">
      <article className="reception-panel reception-personal-panel">
        <div className="reception-panel-heading"><div><p>Mon activit&eacute; &middot; {periodLabels[period].toLowerCase()}</p><h2>Indicateurs personnels</h2></div><Users size={18} /></div>
        <div className="reception-personal-metrics">
          <div className="reception-personal-metric"><span>Clients enregistr&eacute;s</span><strong>{data.personalActivity.clientsCreated}</strong></div>
          <div className="reception-personal-metric"><span>R&eacute;servations cr&eacute;&eacute;es</span><strong>{data.personalActivity.reservationsCreated}</strong></div>
          <div className="reception-personal-metric"><span>Arriv&eacute;es trait&eacute;es</span><strong>{data.personalActivity.checkIns}<small>check-in</small></strong><em>{data.personalActivity.checkOuts} d&eacute;part(s) trait&eacute;(s)</em></div>
          <div className="reception-personal-metric"><span>Paiements enregistr&eacute;s</span><strong>{data.personalActivity.payments}</strong></div>
          <div className="reception-personal-metric is-financial"><span>Montant encaiss&eacute; par moi</span><strong>{formatMoney(data.personalActivity.amountCollected, currency)}</strong></div>
          <div className="reception-personal-metric is-bonus"><span>Bonus g&eacute;n&eacute;r&eacute;s &middot; p&eacute;riode</span><strong>{formatMoney(data.personalFinance.bonusEarned, currency)}</strong></div>
          <div className="reception-personal-metric is-bonus"><span>Bonus vers&eacute;s &middot; p&eacute;riode</span><strong>{formatMoney(data.personalFinance.bonusPaid, currency)}</strong></div>
          <div className="reception-personal-metric is-bonus is-highlight"><span>Bonus cumul&eacute;s &middot; tous s&eacute;jours</span><strong>{formatMoney(data.personalFinance.bonusTotalEarned, currency)}</strong><em>{formatMoney(data.personalFinance.bonusTotalPaid, currency)} vers&eacute;s</em><em>{formatMoney(data.personalFinance.bonusBalance, currency)} restant &agrave; verser</em></div>
          <div className="reception-personal-metric is-commission"><span>Commissions apporteur cumul&eacute;es</span><strong>{formatMoney(data.personalFinance.commissionsTotal, currency)}</strong><em>{data.personalFinance.commissionTotalCount} commission(s) enregistr&eacute;e(s)</em><em>{formatMoney(data.personalFinance.commissionsPaid, currency)} vers&eacute;es sur la p&eacute;riode</em></div>
          <div className="reception-personal-metric is-expense"><span>D&eacute;penses enregistr&eacute;es &middot; p&eacute;riode</span><strong>{formatMoney(data.personalFinance.expensesAmount, currency)}</strong><em>{data.personalFinance.expensesCount} d&eacute;pense(s)</em></div>
        </div>
      </article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Échéances de sieste</p><h2>Alertes temporelles</h2></div><Activity size={18} /></div>{data.stays.siestaAlerts.length ? <ul className="reception-activity-list">{data.stays.siestaAlerts.map((item) => <li key={item.id} className={item.overdue ? 'is-overdue' : ''}><span><strong>{item.client} · ch. {item.room}</strong><small>{item.overdue ? 'Échéance dépassée' : 'Échéance prochaine'} · {item.reference}</small></span><time>{formatDateTime(item.expectedCheckOutAt, timezone)}</time></li>)}</ul> : <p className="reception-note">Aucune sieste proche de son échéance ou dépassée.</p>}</article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Activité de l’équipe · 24 h</p><h2>Opérations récentes</h2></div><Users size={18} /></div>{data.teamActivity.length ? <ul className="reception-activity-list">{data.teamActivity.map((item) => <li key={item.id}><span><strong>{item.actor}</strong><small>{receptionActionLabel(item.action)}</small></span><time>{formatDateTime(item.createdAt, timezone)}</time></li>)}</ul> : <p className="reception-note">Aucune activité enregistrée sur les dernières 24 heures.</p>}</article>
    </div>
    {data.paymentMethods.length === 0 && <div className="reception-alert is-info"><CreditCard size={16} />Aucun moyen de paiement n’est activé pour cet établissement. Les encaissements resteront indisponibles jusqu’à sa configuration.</div>}
    <BusinessActivityExplorer currency={currency} timezone={timezone} />
  </>;
}

function RoomStatusSection({ board, currency, timezone, canReactivate, onReactivate }: { board: Overview['roomBoard'] | null; currency: string; timezone: string; canReactivate: boolean; onReactivate: (reservationId: string, label: string) => void }) {
  if (!board) return <div className="reception-panel reception-room-board"><p className="reception-note">Chargement de l’état des chambres…</p></div>;
  const renderRecentEvents = (events: RecentStayEvent[], eventType: 'check-in' | 'check-out') => events.length
    ? <ul>{events.map((event) => <li key={event.id}><span><b>Ch. {event.room} · {event.client}</b><small>{event.reference} · {event.day === 'today' ? 'Aujourd’hui' : 'Hier'} à {new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short', timeZone: timezone }).format(new Date(event.at))}</small></span>{eventType === 'check-out' && canReactivate && <button type="button" className="reception-button" onClick={() => onReactivate(event.reservationId, `Ch. ${event.room} · ${event.client}`)}>Réactiver le séjour</button>}</li>)}</ul>
    : <p>Aucun {eventType} enregistré hier ou aujourd’hui.</p>;
  return <article className="reception-panel reception-room-board">
    <div className="reception-panel-heading"><div><p>ÉTAT DES CHAMBRES · HIER ET AUJOURD’HUI</p><h2>Chambres libres, occupées et mouvements récents</h2></div><BedDouble size={18} /></div>
    <div className="reception-room-board-grid">
      <section><strong className="is-vacant">Chambres vides · {board.vacant.length}</strong>{board.vacant.length ? <ul>{board.vacant.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.state}{room.floor ? ` · Étage ${room.floor}` : ''}</small><small>Tarif : {room.priceMin === room.priceMax ? formatMoney(room.priceMin, currency) : `${formatMoney(room.priceMin, currency)} – ${formatMoney(room.priceMax, currency)}`}</small></span></li>)}</ul> : <p>Aucune chambre vide.</p>}</section>
      <section><strong className="is-occupied">Chambres Occupées · {board.occupied.length}</strong>{board.occupied.length ? <ul>{board.occupied.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.occupant}</small><small>Départ prévu : {formatDate(room.departureDate)}</small><small>Tarif du séjour : {formatMoney(room.price, currency)}</small></span>{room.departureToday && <em>Départ aujourd’hui</em>}</li>)}</ul> : <p>Aucune chambre occupée.</p>}</section>
      <section><strong className="is-departure">À libérer avant 12 h · {board.departures.length}</strong>{board.departures.length ? <ul>{board.departures.map((room) => <li key={room.id}><span><b>Ch. {room.number}</b><small>{room.occupant}</small><small>Tarif du séjour : {formatMoney(room.price, currency)}</small></span><em>Avant 12 h</em></li>)}</ul> : <p>Aucun départ prévu aujourd’hui.</p>}</section>
      <section><strong className="is-turnover">Check-in enregistrés · hier et aujourd’hui · {board.recentCheckIns.length}</strong>{renderRecentEvents(board.recentCheckIns, 'check-in')}</section>
      <section><strong className="is-turnover">Check-out enregistrés · hier et aujourd’hui · {board.recentCheckOuts.length}</strong>{renderRecentEvents(board.recentCheckOuts, 'check-out')}</section>
    </div>
  </article>;
}

function receptionActionLabel(action: string) {
  const labels: Record<string, string> = {
    RECEPTION_CLIENT_CREATE: 'Client enregistré',
    RECEPTION_RESERVATION_CREATE: 'Réservation créée',
    RECEPTION_STAY_CHECK_IN: 'Check-in effectué',
    RECEPTION_STAY_CHECK_IN_CORRECTED: 'Arrivée corrigée',
    RECEPTION_STAY_LATE_CHECKOUT: 'Décision de départ tardif enregistrée',
    RECEPTION_STAY_CHECK_OUT: 'Check-out effectué',
    RECEPTION_ROOM_MAKE_AVAILABLE: 'Chambre rendue disponible',
    RECEPTION_STAY_REACTIVATE: 'Séjour réactivé après check-out',
    RECEPTION_PAYMENT_COLLECT: 'Paiement enregistré',
    RECEPTION_PAYMENT_DIRECT: 'Paiement direct client',
    RECEPTION_COMMISSION_GROUPED: 'Commission groupée',
    RECEPTION_FOLIO_CORRECTION: 'Correction de montant',
  };
  return labels[action] ?? 'Opération réception';
}

function ReservationsSection({ editClient, data, clients, rooms, roomCatalog, availableRoomIds, availabilityError, form, setForm, newClientForm, setNewClientForm, newClientScan, setNewClientScan, createClient, canCreateClient, permissions, search, setSearch, submitSearch, filters, setFilters, create, confirm, cancel, checkIn, checkOut, edit, assignRoom, extend, occupants, openFolio, payCommission, history, move, currency, timezone, checkOutTime, today }: {
  editClient: (reservation: Reservation) => void;
  data: Reservation[];
  clients: Client[];
  rooms: Room[];
  roomCatalog: Room[];
  availableRoomIds: Set<string>;
  availabilityError: string | null;
  form: { clientId: string; roomId: string; checkInDate: string; checkOutDate: string; checkInTime: string; stayType: 'SIESTA' | 'OVERNIGHT'; agreedRate: string; rateReason: string; includeBreakfast: boolean; breakfastDays: number; includeCommission: boolean; fromSalesAgent: boolean; salesAgentName: string; salesAgentPhone: string; includeReceptionistBonus: boolean; receptionistBonusReason: string; commissionRecipientName: string; commissionRecipientPhone: string; breakfastName: string; adults: number; children: number };
  setForm: (value: { clientId: string; roomId: string; checkInDate: string; checkOutDate: string; checkInTime: string; stayType: 'SIESTA' | 'OVERNIGHT'; agreedRate: string; rateReason: string; includeBreakfast: boolean; breakfastDays: number; includeCommission: boolean; fromSalesAgent: boolean; salesAgentName: string; salesAgentPhone: string; includeReceptionistBonus: boolean; receptionistBonusReason: string; commissionRecipientName: string; commissionRecipientPhone: string; breakfastName: string; adults: number; children: number }) => void;
  newClientForm: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string };
  setNewClientForm: (value: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string }) => void;
  newClientScan: File | null;
  setNewClientScan: (file: File | null) => void;
  createClient: () => void;
  canCreateClient: boolean;
  permissions: string[];
  search: string;
  setSearch: (value: string) => void;
  submitSearch: (event: FormEvent<HTMLFormElement>) => void;
  filters: { status: string; period: string };
  setFilters: (next: { status: string; period: string }) => void;
  create: (event: FormEvent<HTMLFormElement>) => void;
  confirm: (reservation: Reservation) => void;
  cancel: (reservation: Reservation) => void;
  checkIn: (reservation: Reservation) => void;
  checkOut: (reservation: Reservation) => void;
  edit: (reservation: Reservation) => void;
  assignRoom: (reservation: Reservation) => void;
  extend: (reservation: Reservation) => void;
  occupants: (reservation: Reservation) => void;
  openFolio: (reservation: Reservation) => void;
  payCommission: (reservation: Reservation) => void;
  history: (reservation: Reservation) => void;
  move: (reservation: Reservation) => void;
  currency: string;
  timezone: string;
  checkOutTime: string | null;
  today?: string;
}) {
  const [rateReasonDialogOpen, setRateReasonDialogOpen] = useState(false);
  const [showInlineClientForm, setShowInlineClientForm] = useState(false);
  const reservationFormRef = useRef<HTMLFormElement>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const selectedRoom = roomCatalog.find((room) => room.id === form.roomId);
  const availabilityReady = Boolean(form.checkInDate && (form.stayType === 'SIESTA'
    ? form.checkInTime
    : form.checkOutDate && checkOutTime));
  const outsideRateRange = Boolean(
    form.stayType === 'OVERNIGHT'
    && selectedRoom
    && form.agreedRate
    && isRateOutsideRange(form.agreedRate, selectedRoom.nightlyRateMin, selectedRoom.nightlyRateMax),
  );
  const estimatedAccommodation = selectedRoom
    ? form.stayType === 'SIESTA'
      ? Number(form.agreedRate || 0)
      : Number(form.agreedRate || 0) * nightsBetween(form.checkInDate, form.checkOutDate)
    : 0;
  const breakfastUnitPrice = Number(selectedRoom?.breakfastPriceInput ?? 5000);
  const stayNights = nightsBetween(form.checkInDate, form.checkOutDate);
  const breakfastDays = form.includeBreakfast ? Math.min(Math.max(form.breakfastDays || 1, 1), Math.max(stayNights, 1)) : 0;
  const commission = Number(REFERRAL_COMMISSION_XAF);
  const receptionistBonus = form.stayType === 'OVERNIGHT' ? receptionistBonusEntitlement(form.agreedRate, selectedRoom?.nightlyRateMax) : 0;
  const estimatedTotal = estimatedAccommodation + breakfastUnitPrice * breakfastDays;
  const can = (permission: string) => permissions.includes(permission);
  function submitReservation(event: FormEvent<HTMLFormElement>) {
    if ((outsideRateRange && !form.rateReason.trim())
      || (receptionistBonus > 0 && !form.includeReceptionistBonus && !form.receptionistBonusReason.trim())) {
      event.preventDefault();
      setRateReasonDialogOpen(true);
      return;
    }
    create(event);
  }
  function confirmSpecialRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((outsideRateRange && !form.rateReason.trim())
      || (receptionistBonus > 0 && !form.includeReceptionistBonus && !form.receptionistBonusReason.trim())) return;
    setRateReasonDialogOpen(false);
    reservationFormRef.current?.requestSubmit();
  }
  function cancelSpecialRate() {
    setRateReasonDialogOpen(false);
    setForm({ ...form, rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' });
  }
  return <>
    {permissions.includes('reservations.create') && <button type="button" className={`reception-button reception-new-resa${showCreateForm ? '' : ' primary'}`} aria-expanded={showCreateForm} onClick={() => setShowCreateForm((shown) => !shown)}>{showCreateForm ? <X size={15} /> : <Plus size={15} />}{showCreateForm ? 'Masquer le formulaire' : 'Nouvelle réservation'}</button>}
    {permissions.includes('reservations.create') && showCreateForm && (
    <form ref={reservationFormRef} className="reception-form-grid" onSubmit={submitReservation}>
      <div className="reception-form-title"><div><p>Nouvelle réservation</p><h2>Créer un séjour</h2></div></div>
      <label><span>Client</span><select value={form.clientId} onChange={(event) => setForm({ ...form, clientId: event.target.value })} required><option value="">Choisir un client</option>{clients.map((client) => <option value={client.id} key={client.id}>{client.name}{client.phone ? ` · ${client.phone}` : ''}</option>)}</select>{clients.length === 0 && <small>Aucun client enregistré. Créez sa fiche ci-dessous.</small>}</label>
      {canCreateClient && <div className="reception-inline-client">
        <button type="button" className="reception-link-button" aria-expanded={showInlineClientForm} onClick={() => setShowInlineClientForm((shown) => !shown)}>{showInlineClientForm ? 'Masquer la création du client' : 'Créer un client dans ce formulaire'}</button>
        {showInlineClientForm && <div className="reception-inline-client-fields">
          <div className="reception-form-title"><div><p>Nouvelle fiche</p><h3>Créer et sélectionner un client</h3></div></div>
          <label><span>Nom complet</span><input value={newClientForm.name} onChange={(event) => setNewClientForm({ ...newClientForm, name: capitalizeClientName(event.target.value) })} minLength={2} maxLength={160} autoComplete="name" /></label>
          <label><span>Téléphone</span><input value={newClientForm.phone} onChange={(event) => setNewClientForm({ ...newClientForm, phone: event.target.value })} maxLength={40} autoComplete="tel" /></label>
          <label><span>E-mail</span><input type="email" value={newClientForm.email} onChange={(event) => setNewClientForm({ ...newClientForm, email: event.target.value })} maxLength={191} autoComplete="email" /></label>
          <label><span>Nationalité</span><input value={newClientForm.nationality} onChange={(event) => setNewClientForm({ ...newClientForm, nationality: event.target.value })} maxLength={80} /></label>
          <label><span>Adresse</span><input value={newClientForm.address} onChange={(event) => setNewClientForm({ ...newClientForm, address: event.target.value })} maxLength={255} /></label>
          <label><span>Type de pièce d’identité</span><select value={newClientForm.idType} onChange={(event) => setNewClientForm({ ...newClientForm, idType: event.target.value })}>{['', 'Carte nationale d’identité', 'Passeport', 'Carte de séjour', 'Autre'].map((type) => <option value={type} key={type || 'none'}>{type || 'Non renseignée'}</option>)}</select></label>
          <label><span>Numéro de pièce d’identité</span><input value={newClientForm.idNumber} onChange={(event) => setNewClientForm({ ...newClientForm, idNumber: event.target.value })} maxLength={80} /></label>
          <label className="is-wide"><span>Scan de la pièce d’identité</span><IdScanCapture file={newClientScan} onChange={setNewClientScan} emptyHint="Photo ou scan · JPEG, PNG, WebP ou PDF · 5 Mo max." /></label>
          <label className="is-wide"><span>Informations complémentaires</span><textarea value={newClientForm.notes} onChange={(event) => setNewClientForm({ ...newClientForm, notes: event.target.value })} maxLength={500} rows={2} /></label>
          <button type="button" className="reception-button primary" onClick={createClient}><Plus size={15} />Enregistrer et sélectionner le client</button>
        </div>}
      </div>}
      <label><span>Type de séjour</span><select value={form.stayType} onChange={(event) => setForm({ ...form, stayType: event.target.value as 'SIESTA' | 'OVERNIGHT', checkInTime: event.target.value === 'SIESTA' ? '' : form.checkInTime, roomId: '', agreedRate: '', rateReason: '', includeBreakfast: false, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '' })}><option value="OVERNIGHT">Nuitée(s)</option><option value="SIESTA">Sieste · durée fixe 3 h 30</option></select></label>
      <label><span>Date d’arrivée</span><DateInput min={today ? addDays(today, form.stayType === 'SIESTA' ? -1 : -7) : undefined} value={form.checkInDate} onChange={(event) => setForm({ ...form, checkInDate: event.target.value, roomId: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} required /><small>{form.stayType === 'SIESTA' ? 'Une sieste peut être enregistrée le jour même ou la veille.' : 'Jusqu’à 7 jours dans le passé pour enregistrer un client déjà arrivé.'}</small></label>
      {form.stayType === 'OVERNIGHT'
        ? <label><span>Date de départ</span><DateInput value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value, roomId: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} required /><small>Arrivée à l’heure souhaitée ; départ à {checkOutTime ?? '12:00'} ({timezone}).</small></label>
        : <label><span>Heure prévue d’arrivée ({timezone})</span><input type="time" value={form.checkInTime} onChange={(event) => setForm({ ...form, checkInTime: event.target.value, roomId: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} required /><small>La durée réelle de 3 h 30 commencera au check-in, selon l’heure du serveur.</small></label>}
      <label><span>Chambre</span><select value={form.roomId} onChange={(event) => {
        const room = rooms.find((item) => item.id === event.target.value);
        setForm({ ...form, roomId: event.target.value, agreedRate: room ? (form.stayType === 'OVERNIGHT' ? room.nightlyRateMin : (room.siestaRateMin ?? '')) : '', rateReason: '', includeBreakfast: false, includeCommission: false, includeReceptionistBonus: false, receptionistBonusReason: '', commissionRecipientName: '', commissionRecipientPhone: '' });
      }}><option value="">Attribuer plus tard</option>{roomCatalog.map((room) => {
        const available = availableRoomIds.has(room.id);
        const unavailableLabel = !availabilityReady ? ' · sélectionnez les dates et heures' : ' · Indisponible';
        return <option value={room.id} key={room.id} disabled={!available}>
          {room.number} · {room.category} · {form.stayType === 'SIESTA' ? 'prix convenu' : roomNightlyRateLabel(room, currency)}{available ? '' : unavailableLabel}
        </option>;
      })}</select><small>{selectedRoom ? 'Tarif exigé dès maintenant.' : 'Sans chambre : le tarif sera saisi lors de l’attribution. Les chambres indisponibles sont désactivées.'}</small>{availabilityReady && availableRoomIds.size === 0 && <small>Aucune chambre n’est disponible sur cette période.</small>}</label>
      <div className="reception-field"><span className="reception-checkbox"><input id="from-sales-agent" type="checkbox" checked={form.fromSalesAgent} onChange={(event) => setForm({ ...form, fromSalesAgent: event.target.checked, ...(event.target.checked ? { includeCommission: false } : {}) })} /><label htmlFor="from-sales-agent">Client amené par une commerciale</label></span>{form.fromSalesAgent && <><label>Nom de la commerciale<input value={form.salesAgentName} onChange={(event) => setForm({ ...form, salesAgentName: event.target.value })} required minLength={2} maxLength={70} /></label><label>Téléphone de la commerciale<input type="tel" value={form.salesAgentPhone} onChange={(event) => setForm({ ...form, salesAgentPhone: event.target.value })} required minLength={6} maxLength={25} /></label></>}</div>
      {selectedRoom && <div className="reception-field"><span>{form.stayType === 'SIESTA' ? `Prix de sieste (${currency})` : `Tarif chambre par nuit (${currency})`}</span><input type="number" min="0.01" step="0.01" value={form.agreedRate} onChange={(event) => setForm({ ...form, agreedRate: event.target.value, rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' })} required />{form.stayType === 'OVERNIGHT' && <><small>{selectedRoom.nightlyRateMin === selectedRoom.nightlyRateMax ? `Tarif chambre : ${formatInputMoney(selectedRoom.nightlyRateMin, currency)} par nuit.` : `Fourchette chambre : ${formatInputMoney(selectedRoom.nightlyRateMin, currency)} – ${formatInputMoney(selectedRoom.nightlyRateMax, currency)} par nuit.`}</small>{<><span className="reception-checkbox"><input id="include-breakfast" type="checkbox" checked={form.includeBreakfast} onChange={(event) => setForm({ ...form, includeBreakfast: event.target.checked, breakfastDays: event.target.checked ? Math.max(nightsBetween(form.checkInDate, form.checkOutDate), 1) : form.breakfastDays })} /><label htmlFor="include-breakfast">Associer le petit-déjeuner à la chambre (+{formatInputMoney(breakfastUnitPrice, currency)}/jour)</label></span>{form.includeBreakfast && <><label>Nombre de jours de petit-déjeuner<select value={breakfastDays || 1} onChange={(event) => setForm({ ...form, breakfastDays: Number(event.target.value) })}>{Array.from({ length: Math.max(stayNights, 1) }, (_, index) => index + 1).map((day) => <option value={day} key={day}>{day} jour{day > 1 ? 's' : ''} · {formatInputMoney(breakfastUnitPrice * day, currency)}</option>)}</select></label><label>Nom du petit-déjeuner<input value={form.breakfastName} onChange={(event) => setForm({ ...form, breakfastName: event.target.value })} required maxLength={160} /></label></>}</>}{!form.fromSalesAgent && <><span className="reception-checkbox"><input id="include-commission" type="checkbox" checked={form.includeCommission} onChange={(event) => setForm({ ...form, includeCommission: event.target.checked })} /><label htmlFor="include-commission">Verser la commission de cette réservation depuis la caisse ({formatInputMoney(commission, currency)})</label></span>{form.includeCommission && <><label>Nom de la personne qui a apporté le client<input value={form.commissionRecipientName} onChange={(event) => setForm({ ...form, commissionRecipientName: event.target.value })} required minLength={2} maxLength={70} /></label><label>Téléphone de cette personne<input type="tel" value={form.commissionRecipientPhone} onChange={(event) => setForm({ ...form, commissionRecipientPhone: event.target.value })} required minLength={6} maxLength={25} /></label></>}</>}<small>Commission apporteur : forfait de 5 000 XAF par réservation en nuitée lorsque la case est cochée. Bonus logement réceptionniste : 0 jusqu’à 20 000, 1 000 de 20 000,01 à 25 000, 1 500 de 25 000,01 à 30 000, 2 000 de 30 000,01 à 35 000, et 3 000 de 35 000,01 à 40 000 XAF.</small></>}{form.stayType === 'SIESTA' && (selectedRoom.siestaRateMin && selectedRoom.siestaRateMax ? <small>{selectedRoom.siestaRateMin === selectedRoom.siestaRateMax ? `Tarif sieste fixe : ${formatInputMoney(selectedRoom.siestaRateMin, currency)}.` : `Tarif sieste autorisé : ${formatInputMoney(selectedRoom.siestaRateMin, currency)} – ${formatInputMoney(selectedRoom.siestaRateMax, currency)}.`}</small> : <small>Aucun tarif de sieste configuré pour cette chambre.</small>)}</div>}
      <label><span>Adultes</span><input type="number" min={1} value={form.adults} onChange={(event) => setForm({ ...form, adults: Number(event.target.value) })} required /></label>
      <label><span>Enfants</span><input type="number" min={0} value={form.children} onChange={(event) => setForm({ ...form, children: Number(event.target.value) })} required /></label>
      <div className="reception-estimate"><span>{selectedRoom ? `Total estimé (${currency}) ${form.stayType === 'SIESTA' ? '· prix convenu' : `· ${nightsBetween(form.checkInDate, form.checkOutDate)} nuit(s)${form.includeBreakfast ? ` · petit déjeuner × ${breakfastDays} j` : ''}`}` : 'Hébergement · à définir à l’attribution'}</span><strong>{selectedRoom ? formatInputMoney(estimatedTotal, currency) : '—'}</strong></div>
      <button className="reception-button primary" disabled={!clients.length || (Boolean(selectedRoom) && Number(form.agreedRate) <= 0) || (form.stayType === 'OVERNIGHT' && !checkOutTime)}>Créer la réservation</button>
    </form>
    )}
    {rateReasonDialogOpen && selectedRoom && <div className="reception-modal-backdrop reception-rate-reason-backdrop" role="presentation"><form className="reception-modal reception-rate-reason-modal" role="dialog" aria-modal="true" aria-labelledby="reception-rate-reason-title" onSubmit={confirmSpecialRate}>
      <div className="reception-modal-head"><div className="reception-rate-reason-title"><span className="reception-rate-reason-icon"><ShieldAlert size={20} /></span><div><p>Validation · chambre {selectedRoom.number}</p><h2 id="reception-rate-reason-title">Tarif et bonus</h2></div></div><button type="button" className="reception-icon-button" onClick={cancelSpecialRate} aria-label="Fermer"><X size={18} /></button></div>
      {(outsideRateRange || receptionistBonus > 0) && <div className="reception-rate-reason-summary">{outsideRateRange && <><div><span>Tarif saisi</span><strong>{formatInputMoney(form.agreedRate, currency)}</strong></div><div><span>Tarif autorisé</span><strong>{roomNightlyRateLabel(selectedRoom, currency)}</strong></div></>}{receptionistBonus > 0 && <div><span>Bonus logement calculé</span><strong>{formatInputMoney(String(receptionistBonus), currency)}</strong></div>}</div>}
      {outsideRateRange && <><p className="reception-rate-reason-copy">Ce montant sort de la fourchette chambre autorisée. Indiquez le motif de cette dérogation pour poursuivre la création de la réservation.{selectedRoom.optionalMeal && ` Le ${selectedRoom.optionalMeal.name.toLowerCase()} facultatif (${formatInputMoney(selectedRoom.optionalMeal.price, currency)}) se commande séparément au restaurant.`}</p><label className="reception-rate-reason-field"><span>Motif de la dérogation tarifaire</span><input type="text" maxLength={500} value={form.rateReason} onChange={(event) => setForm({ ...form, rateReason: event.target.value })} required autoFocus placeholder="Ex. accord exceptionnel avec le client" /></label></>}
      {receptionistBonus > 0 && <><p className="reception-rate-reason-copy">Le bonus est facultatif : cochez-le pour l’enregistrer comme montant à verser au réceptionniste. Le versement et la déduction de caisse seront effectués plus tard par la direction. Si vous ne l’accordez pas, indiquez le motif de cette dérogation.</p><label className="reception-checkbox"><input type="checkbox" checked={form.includeReceptionistBonus} onChange={(event) => setForm({ ...form, includeReceptionistBonus: event.target.checked, receptionistBonusReason: event.target.checked ? '' : form.receptionistBonusReason })} /><span>Accorder le bonus logement au réceptionniste ({formatInputMoney(String(receptionistBonus), currency)}) — à verser par la direction</span></label>{!form.includeReceptionistBonus && <label className="reception-rate-reason-field"><span>Motif de la dérogation au bonus</span><input type="text" maxLength={500} value={form.receptionistBonusReason} onChange={(event) => setForm({ ...form, receptionistBonusReason: event.target.value })} required={!form.includeReceptionistBonus} placeholder="Ex. bonus non accordé pour ce séjour" /></label>}</>}
      <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={cancelSpecialRate}>Annuler</button><button type="submit" className="reception-button primary">Valider et créer</button></div>
    </form></div>}
    {availabilityError && <div className="reception-alert is-error" role="alert">{availabilityError}</div>}

    <div className="reception-period-filter" role="group" aria-label="Filtres des réservations">
      <span>Filtres :</span>
      <button type="button" className={`reception-chip${!filters.status && filters.period === 'all' ? ' is-active' : ''}`} onClick={() => setFilters({ status: '', period: 'all' })}>Toutes</button>
      <button type="button" className={`reception-chip${filters.status === 'PENDING' ? ' is-active' : ''}`} onClick={() => setFilters({ status: 'PENDING', period: 'all' })}>En attente</button>
      <button type="button" className={`reception-chip${filters.status === 'CONFIRMED' ? ' is-active' : ''}`} onClick={() => setFilters({ status: 'CONFIRMED', period: 'all' })}>Confirmées</button>
      <button type="button" className={`reception-chip${filters.status === 'CANCELLED' ? ' is-active' : ''}`} onClick={() => setFilters({ status: 'CANCELLED', period: 'all' })}>Annulées</button>
      <button type="button" className={`reception-chip${filters.period === 'upcoming' ? ' is-active' : ''}`} onClick={() => setFilters({ status: '', period: 'upcoming' })}>À venir</button>
      <button type="button" className={`reception-chip${filters.period === 'inhouse' ? ' is-active' : ''}`} onClick={() => setFilters({ status: '', period: 'inhouse' })}>En séjour</button>
      <button type="button" className={`reception-chip${filters.period === 'past' ? ' is-active' : ''}`} onClick={() => setFilters({ status: '', period: 'past' })}>Passées</button>
    </div>
    <form className="reception-search-row" onSubmit={submitSearch}>
      <div className="reception-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Référence, client, téléphone ou chambre" /><button className="reception-button" type="submit">Rechercher</button></div>
      <span>{data.length} réservation(s) affichée(s)</span>
    </form>

    <ReservationList editClient={editClient} data={data} unfiltered={!search && !filters.status && filters.period === 'all'} currency={currency} timezone={timezone} today={today} can={can} confirm={confirm} cancel={cancel} checkIn={checkIn} checkOut={checkOut} edit={edit} assignRoom={assignRoom} extend={extend} occupants={occupants} openFolio={openFolio} payCommission={payCommission} history={history} move={move} />
  </>;
}

const TABLE_PAGE = 20;

// Tableau qui devient une liste de fiches quand la place manque, affichée par paquets.
function CardTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(TABLE_PAGE);
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const titles = [...root.querySelectorAll('thead th')].map((cell) => cell.textContent ?? '');
    const rows = [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
    rows.forEach((row, index) => {
      row.hidden = index >= limit;
      [...row.cells].forEach((cell, column) => cell.setAttribute('data-label', cell.colSpan > 1 ? '' : titles[column] ?? ''));
    });
    setHidden(Math.max(rows.length - limit, 0));
  });
  return <div className="reception-cards">
    <div className="reception-table-wrap" ref={ref}>{children}</div>
    {hidden > 0 && <button type="button" className="reception-link-button reception-resa-more" onClick={() => setLimit((current) => current + TABLE_PAGE)}>Afficher plus ({hidden} restant(s))</button>}
  </div>;
}

const RESERVATION_PAGE = 15;
const reservationGroups: { id: string; title: string; statuses: string[]; openByDefault: boolean }[] = [
  { id: 'inhouse', title: 'En séjour', statuses: ['CHECKED_IN'], openByDefault: true },
  { id: 'arrivals', title: 'À accueillir', statuses: ['PENDING', 'CONFIRMED'], openByDefault: true },
  { id: 'done', title: 'Séjours terminés', statuses: ['CHECKED_OUT'], openByDefault: false },
  { id: 'cancelled', title: 'Annulées', statuses: ['CANCELLED'], openByDefault: false },
];

type ReservationAction = (reservation: Reservation) => void;

function ReservationList({ editClient, data, unfiltered, currency, timezone, today, can, confirm, cancel, checkIn, checkOut, edit, assignRoom, extend, occupants, openFolio, payCommission, history, move }: {
  editClient: ReservationAction; data: Reservation[]; unfiltered: boolean; currency: string; timezone: string; today?: string; can: (permission: string) => boolean;
  confirm: ReservationAction; cancel: ReservationAction; checkIn: ReservationAction; checkOut: ReservationAction; edit: ReservationAction; assignRoom: ReservationAction;
  extend: ReservationAction; occupants: ReservationAction; openFolio: ReservationAction; payCommission: ReservationAction; history: ReservationAction; move: ReservationAction;
}) {
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const groups = reservationGroups.map((group) => {
    const items = data.filter((reservation) => group.statuses.includes(reservation.status));
    if (group.id === 'inhouse') items.sort((a, b) => a.checkOutDate.localeCompare(b.checkOutDate));
    if (group.id === 'arrivals') items.sort((a, b) => a.checkInDate.localeCompare(b.checkInDate));
    return { ...group, items };
  }).filter((group) => group.items.length);

  if (!data.length) return <div className="reception-panel"><EmptyState text="Aucune réservation ne correspond à la recherche." /></div>;

  function actions(reservation: Reservation) {
    const waiting = ['PENDING', 'CONFIRMED'].includes(reservation.status);
    const present = reservation.status === 'CHECKED_IN';
    const list: { label: string; run: ReservationAction; show: boolean; danger?: boolean }[] = [
      { label: 'Check-out', run: checkOut, show: present && can('stays.checkout') },
      { label: 'Attribuer ch.', run: assignRoom, show: waiting && !reservation.room && can('reservations.update') },
      { label: 'Confirmer', run: confirm, show: reservation.status === 'PENDING' && can('reservations.confirm') },
      { label: 'Check-in', run: checkIn, show: reservation.status === 'CONFIRMED' && Boolean(reservation.room) && can('stays.checkin') },
      { label: 'Folio', run: openFolio, show: Boolean(reservation.folio) && can('folios.view') },
      { label: 'Prolonger', run: extend, show: present && reservation.stayType === 'OVERNIGHT' && can('stays.extend') },
      { label: 'Changer ch.', run: move, show: present && can('reservations.update') },
      { label: 'Occupants', run: occupants, show: present && can('stays.extend') },
      { label: 'Commission', run: payCommission, show: can('payments.collect') && reservation.stayType === 'OVERNIGHT' && reservation.status !== 'CANCELLED' && Boolean(reservation.room) },
      { label: 'Modifier', run: edit, show: (waiting || present || reservation.status === 'CHECKED_OUT') && can('reservations.update') },
      { label: 'Fiche client', run: editClient, show: !['CANCELLED'].includes(reservation.status) && can('clients.update') },
      { label: 'Historique', run: history, show: true },
      { label: 'Annuler', run: cancel, show: waiting && can('reservations.cancel'), danger: true },
    ];
    return list.filter((action) => action.show);
  }

  return <div className="reception-resa">
    {groups.map((group) => {
      const open = toggled[group.id] ?? (group.openByDefault || !unfiltered || groups.length === 1);
      const limit = limits[group.id] ?? RESERVATION_PAGE;
      return <section key={group.id} className="reception-panel reception-resa-group">
        <button type="button" className="reception-resa-group-head" aria-expanded={open} onClick={() => setToggled((current) => ({ ...current, [group.id]: !open }))}>
          <h2>{group.title}</h2><b>{group.items.length}</b><span>{open ? 'Replier' : 'Afficher'}</span>
        </button>
        {open && <ul>
          {group.items.slice(0, limit).map((reservation) => {
            const available = actions(reservation);
            const main = available[0];
            const isExpanded = expanded === reservation.id;
            const due = Number(reservation.folio?.balance ?? reservation.totalAmount);
            const cancelled = reservation.status === 'CANCELLED';
            const leavesToday = reservation.status === 'CHECKED_IN' && Boolean(today) && reservation.checkOutDate.slice(0, 10) <= today!;
            return <li key={reservation.id} className={`reception-resa-row${isExpanded ? ' is-expanded' : ''}`}>
              <div className={`reception-resa-room${reservation.room ? '' : ' is-empty'}`}><small>Ch.</small><strong>{reservation.room?.number ?? '—'}</strong></div>
              <div className="reception-resa-client"><strong>{reservation.client.name}</strong><small>{reservation.client.phone ?? reservation.reference}{reservation.stayType === 'SIESTA' ? ' · Sieste' : ''}</small></div>
              <div className="reception-resa-dates"><span>{formatDate(reservation.checkInDate)} → {formatDate(reservation.checkOutDate)}</span>{leavesToday && <em>Départ à traiter</em>}</div>
              <div className="reception-resa-amount">{cancelled ? <small>—</small> : due > 0 ? <><strong className="is-due">{formatMoney(due, currency)}</strong><small>à payer</small></> : <><strong>{formatMoney(reservation.folio?.billed ?? reservation.totalAmount, currency)}</strong><small>soldé</small></>}</div>
              <div className="reception-resa-status"><StatusBadge value={reservation.status} /></div>
              <div className="reception-resa-actions">
                {main && <button type="button" className="reception-button primary" onClick={() => main.run(reservation)}>{main.label}</button>}
                <button type="button" className="reception-button" aria-expanded={isExpanded} onClick={() => setExpanded(isExpanded ? null : reservation.id)}>{isExpanded ? 'Fermer' : 'Options'}</button>
              </div>
              {isExpanded && <div className="reception-resa-detail">
                <dl>
                  <div><dt>Référence</dt><dd>{reservation.reference}</dd></div>
                  <div><dt>Chambre</dt><dd>{reservation.room ? `${reservation.room.number} · ${reservation.room.category}` : 'À attribuer'}</dd></div>
                  <div><dt>Séjour</dt><dd>{reservation.stayType === 'SIESTA' ? 'Sieste · 3 h 30, départ automatique' : 'Nuitée'}</dd></div>
                  <div><dt>Facturé / encaissé / dû</dt><dd>{formatMoney(reservation.folio?.billed ?? reservation.totalAmount, currency)} / {formatMoney(reservation.folio?.paid ?? '0', currency)} / {formatMoney(due, currency)}</dd></div>
                  <div><dt>Créée par</dt><dd>{reservation.createdByName ?? '—'} · {formatDateTime(reservation.createdAt, timezone)}</dd></div>
                  {reservation.stay?.checkedInAt && <div><dt>Arrivée réelle</dt><dd>{formatDateTime(reservation.stay.checkedInAt, timezone)}{reservation.stay.checkInRecordedAt && reservation.stay.checkInRecordedAt !== reservation.stay.checkedInAt ? ` · saisie ${formatDateTime(reservation.stay.checkInRecordedAt, timezone)}` : ''}</dd></div>}
                  {reservation.stay?.expectedCheckOutAt && <div><dt>Fin prévue</dt><dd>{formatDateTime(reservation.stay.expectedCheckOutAt, timezone)}</dd></div>}
                  {reservation.rateReason && <div><dt>Tarif spécial</dt><dd>{reservation.rateReason}</dd></div>}
                </dl>
                <div className="reception-row-actions">{available.slice(1).map((action) => <button key={action.label} type="button" className={`reception-button${action.danger ? ' danger' : ''}`} onClick={() => action.run(reservation)}>{action.label}</button>)}</div>
              </div>}
            </li>;
          })}
        </ul>}
        {open && group.items.length > limit && <button type="button" className="reception-link-button reception-resa-more" onClick={() => setLimits((current) => ({ ...current, [group.id]: limit + RESERVATION_PAGE }))}>Afficher plus ({group.items.length - limit} restant(s))</button>}
      </section>;
    })}
  </div>;
}

function ClientsSection({ data, form, setForm, idScan, setIdScan, search, setSearch, submitSearch, create, openDetail, edit, canEdit, canCreate, timezone }: {
  data: Client[];
  form: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string };
  setForm: (value: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string }) => void;
  idScan: File | null;
  setIdScan: (file: File | null) => void;
  search: string;
  setSearch: (value: string) => void;
  submitSearch: (event: FormEvent<HTMLFormElement>) => void;
  create: (event: FormEvent<HTMLFormElement>) => void;
  openDetail: (client: Client) => void;
  edit: (client: Client) => void;
  canEdit: boolean;
  canCreate: boolean;
  timezone: string;
}) {
  const idTypes = ['', 'Carte nationale d’identité', 'Passeport', 'Carte de séjour', 'Autre'];
  return <>
    {canCreate && (
    <form className="reception-client-form" onSubmit={create}><div className="reception-form-title"><div><p>Fiche client</p><h2>Créer un client</h2></div><span className="reception-note">Le créateur de la fiche est enregistré définitivement.</span></div><label><span>Nom complet</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} minLength={2} maxLength={160} required /></label><label><span>Téléphone</span><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} maxLength={40} autoComplete="tel" /></label><label><span>E-mail</span><input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={191} autoComplete="email" /></label><label><span>Nationalité</span><input value={form.nationality} onChange={(event) => setForm({ ...form, nationality: event.target.value })} maxLength={80} /></label><label><span>Adresse</span><input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} maxLength={255} /></label><label><span>Type de pièce d’identité</span><select value={form.idType} onChange={(event) => setForm({ ...form, idType: event.target.value })}>{idTypes.map((type) => <option value={type} key={type || 'none'}>{type || 'Non renseignée'}</option>)}</select></label><label><span>Numéro de pièce d’identité</span><input value={form.idNumber} onChange={(event) => setForm({ ...form, idNumber: event.target.value })} maxLength={80} /></label><label className="is-wide"><span>Scan de la pièce d’identité</span><IdScanCapture file={idScan} onChange={setIdScan} emptyHint="Photo ou scan · JPEG, PNG, WebP ou PDF · 5 Mo max. Consigné avec le nom du réceptionniste." /></label><label className="is-wide"><span>Informations complémentaires</span><textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} maxLength={500} rows={2} /></label><button className="reception-button primary"><Plus size={15} />Enregistrer le client</button></form>
    )}
    <form className="reception-search-row" onSubmit={submitSearch}><div className="reception-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nom, téléphone, e-mail, pièce d’identité ou référence" /><button type="submit" className="reception-button">Rechercher</button></div><span>{data.length} fiche(s)</span></form>
    <div className="reception-panel reception-table-panel"><div className="reception-panel-heading"><div><p>Établissement actif</p><h2>Clients</h2></div></div>{data.length ? <CardTable><table className="reception-table"><thead><tr><th>Client</th><th>Contact</th><th>Créé par</th><th>Séjours</th><th></th></tr></thead><tbody>{data.map((client) => <tr key={client.id}><td><strong>{client.name}</strong>{client.idNumber ? <small>Pièce : {client.idType ?? '—'} · {client.idNumber}</small> : null}{client.idDocumentName ? <small>Scan de la pièce enregistré</small> : <small className="is-missing">Scan de la pièce manquant</small>}</td><td>{client.phone ?? '—'}<small>{client.email ?? ''}</small></td><td>{client.createdByName ?? client.creator?.name ?? 'Historique non attribué'}<small>{client.createdAt ? formatDateTime(client.createdAt, timezone) : ''}</small></td><td>{client._count?.reservations ?? 0}</td><td><div className="reception-row-actions"><button className="reception-button" onClick={() => openDetail(client)}>Historique</button>{canEdit && <button className="reception-button" onClick={() => edit(client)}>Modifier</button>}</div></td></tr>)}</tbody></table></CardTable> : <EmptyState text="Aucun client enregistré dans cet établissement." />}</div>
  </>;
}

function FolioSection({ data, payerName, setPayerName, currency, timezone, methods, cashOpen, service, setService, addService, issueInvoice, printInvoice, payment, setPayment, collect, allocateCredit, allocatingCredit, openReservations, openCash, correct }: {
  correct: ((input: FolioCorrectionInput, excess: number) => Promise<boolean>) | null;
  data: Folio | null;
  payerName: string;
  setPayerName: (value: string) => void;
  currency: string;
  timezone: string;
  methods: PaymentMethod[];
  cashOpen: boolean;
  service: { description: string; amount: string };
  setService: (value: { description: string; amount: string }) => void;
  addService: (event: FormEvent<HTMLFormElement>) => void;
  issueInvoice: () => void;
  printInvoice: () => void;
  payment: { paymentMethodId: string; amount: string; reference: string };
  setPayment: (value: { paymentMethodId: string; amount: string; reference: string }) => void;
  collect: (event: FormEvent<HTMLFormElement>) => void;
  allocateCredit: () => void;
  allocatingCredit: boolean;
  openReservations: () => void;
  openCash: () => void;
}) {
  if (!data) return <div className="reception-panel"><EmptyState text="Sélectionnez une réservation pour ouvrir son folio." /><button className="reception-button primary" onClick={openReservations}>Voir les réservations</button></div>;
  const folioCurrency = data.invoice?.currency ?? currency;
  const billedAmount = Number(data.billed);
  const paidAmount = Number(data.paid);
  const balanceAmount = Number(data.balance);
  const paymentStage = billedAmount <= 0 ? 'waiting' : balanceAmount <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
  const paymentStageLabel = paymentStage === 'paid' ? 'Soldé' : paymentStage === 'partial' ? 'Partiellement réglé' : paymentStage === 'unpaid' ? 'Impayé' : 'En attente';
  const paymentStageDetail = paymentStage === 'waiting'
    ? 'En attente des dépenses'
    : paymentStage === 'paid'
      ? 'Aucun solde restant'
      : paymentStage === 'partial'
        ? `${formatMoney(data.balance, folioCurrency)} restent à payer`
        : data.invoice
          ? `${formatMoney(data.balance, folioCurrency)} restent à payer`
          : `Impayé · facture à produire · ${formatMoney(data.balance, folioCurrency)} dus`;
  return <>
    <div className="reception-folio-heading"><div><p>Folio · {data.reservation.reference}</p><h2>{data.reservation.client.name} · {data.reservation.room ? `chambre ${data.reservation.room}` : 'chambre à attribuer'}</h2><span>{data.reservation.stayType === 'SIESTA' ? 'Sieste · durée fixe 3 h 30' : `${nightsBetween(data.reservation.checkInDate, data.reservation.checkOutDate)} nuitée(s)`} · {formatDate(data.reservation.checkInDate)} – {formatDate(data.reservation.checkOutDate)}</span></div><StatusBadge value={data.status} /></div>
    <div className="reception-folio-totals"><div><span>Facturé</span><strong>{formatMoney(data.billed, folioCurrency)}</strong></div><div><span>Encaissé</span><strong>{formatMoney(data.paid, folioCurrency)}</strong></div><div className="is-due"><span>Reste dû</span><strong>{formatMoney(data.balance, folioCurrency)}</strong></div></div>
    <section className="reception-folio-progress" aria-label="Cheminement de facturation et de paiement">
      <article className={billedAmount > 0 ? 'is-complete' : 'is-waiting'}><span>ÉTAPE 1</span><strong>Dépenses enregistrées</strong><small>{billedAmount > 0 ? `${formatMoney(data.billed, folioCurrency)} au folio` : 'En attente de dépenses'}</small></article>
      <article className={data.invoice ? 'is-complete' : billedAmount > 0 ? 'is-current' : 'is-waiting'}><span>ÉTAPE 2</span><strong>Production de la facture</strong><small>{data.invoice ? `${data.invoice.number} · émise` : billedAmount > 0 ? 'À produire depuis le folio' : 'En attente de dépenses'}</small></article>
      <article className={`is-${paymentStage}`}><span>ÉTAPE 3</span><strong>{paymentStageLabel}</strong><small>{paymentStageDetail}</small></article>
    </section>
    <div className="reception-overview-grid">
      <section className="reception-panel"><div className="reception-panel-heading"><div><p>Pièces du séjour</p><h2>Lignes du folio</h2></div><FileText size={18} /></div>{data.lines.length ? <div className="reception-folio-lines">{data.lines.map((line) => <div key={line.id}><span>{line.description}<small>{line.type === 'ACCOMMODATION' ? 'Hébergement' : 'Prestation'}</small></span><strong>{formatMoney(line.amount, folioCurrency)}</strong></div>)}</div> : <EmptyState text="Aucune ligne sur ce folio." />}{data.invoice ? <div className="reception-invoice-chip"><FileText size={15} />Facture {data.invoice.number} · {formatMoney(data.invoice.totalAmount, data.invoice.currency)}<small>Payeur : {data.invoice.payerName ?? data.reservation.client.name}</small><small>Caissier : {data.invoice.cashierName ?? '—'}</small><small>Émise le {formatDateTime(data.invoice.issuedAt, timezone)}</small><small>Moyen(s) de paiement : {paymentMethodNames(data.payments).join(', ') || 'Aucun règlement enregistré'}</small><button className="reception-button" onClick={printInvoice}>Imprimer la facture</button></div> : <div className="reception-operation-form"><label><span>Nom du payeur sur la facture</span><input value={payerName} onChange={(event) => setPayerName(event.target.value)} minLength={2} maxLength={160} required /></label><button className="reception-button" disabled={data.status !== 'OPEN'} onClick={issueInvoice}>Créer la facture</button></div>}</section>
      <form className="reception-panel reception-operation-form" onSubmit={collect}>
        <div className="reception-panel-heading"><div><p>Encaissements</p><h2>Règlements & avoirs</h2></div><CreditCard size={18} /></div>
        {Number(data.clientCredit.total) > 0 && <div className="reception-note">
          <strong>Avoir client disponible : {formatMoney(data.clientCredit.total, folioCurrency)}</strong>
          <span>{data.clientCredit.payments.length} règlement(s) antérieur(s) non imputé(s){data.invoice ? ` · facture ${data.invoice.number}` : ''}.</span>
          <button type="button" className="reception-button" disabled={allocatingCredit || data.balance === '0.00'} onClick={allocateCredit}>{allocatingCredit ? 'Imputation…' : 'Imputer l’avoir sur ce folio'}</button>
        </div>}
        {data.payments.length ? <div className="reception-folio-lines">{data.payments.map((item) => <div key={item.id}><span>{item.method}{item.credit ? ' · avoir imputé' : ''}<small>{formatDateTime(item.createdAt, timezone)}{item.reference ? ` · ${item.reference}` : ''}{item.description ? ` · ${item.description}` : ''}</small></span><strong>{formatMoney(item.amount, folioCurrency)}</strong></div>)}</div> : <EmptyState text="Aucun règlement enregistré." />}
        {(data.status === 'OPEN' || data.invoice) && data.balance !== '0.00' && <>
          {!cashOpen && <p className="reception-note">Ouvrez la caisse pour encaisser. <button type="button" className="reception-link-button" onClick={openCash}>Accéder à la caisse</button></p>}
          {methods.length === 0 && <p className="reception-note">Aucun moyen de paiement actif pour cet établissement.</p>}
          <label><span>Montant à encaisser ({currency}) · solde {formatMoney(data.balance, currency)}</span><input type="number" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value })} min="0.01" step="0.01" max={data.paymentAmount} required /></label>
          <label><span>Moyen de paiement</span><select value={payment.paymentMethodId} onChange={(event) => setPayment({ ...payment, paymentMethodId: event.target.value })} required><option value="">Choisir…</option>{methods.map((method) => <option value={method.id} key={method.id}>{method.name}</option>)}</select></label>
          <label><span>Référence de transaction (facultative)</span><input value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} maxLength={100} /></label>
          <div className="reception-row-actions">
            <button type="button" className="reception-button" onClick={() => setPayment({ ...payment, amount: data.paymentAmount })}>Solde restant</button>
            <button className="reception-button primary" disabled={!methods.length}>{data.invoice ? 'Confirmer l’encaissement' : 'Encaisser un acompte'}</button>
          </div>
        </>}
        {data.balance === '0.00' && billedAmount > 0 && <p className="reception-note">Solde réglé{data.invoice ? ` · facture ${data.invoice.number} acquittée` : ''}.</p>}
      </form>
    </div>
    {correct && <FolioCorrectionForm key={`${data.id}-${data.billed}`} lines={data.lines} nights={data.reservation.stayType === 'SIESTA' ? null : nightsBetween(data.reservation.checkInDate, data.reservation.checkOutDate)} paid={data.paid} invoiced={Boolean(data.invoice)} submit={correct} />}
    <div className="reception-overview-grid">
      {data.status === 'OPEN' && !data.invoice && <form className="reception-panel reception-operation-form" onSubmit={addService}><div className="reception-panel-heading"><div><p>Prestation autorisée</p><h2>Ajouter au folio</h2></div><Plus size={18} /></div><label><span>Libellé</span><input value={service.description} onChange={(event) => setService({ ...service, description: event.target.value })} minLength={2} maxLength={200} required /></label><label><span>Montant ({currency})</span><input type="number" value={service.amount} onChange={(event) => setService({ ...service, amount: event.target.value })} min="0.01" step="0.01" max="99999999.99" required /></label><button className="reception-button primary">Ajouter la prestation</button></form>}
    </div>
  </>;
}

type PlanningStayAction = 'folio' | 'move' | 'occupants' | 'extend' | 'check-out';

function PlanningSection({ data, currency, from, to, setPlanner, search, canRelease, busy, makeAvailable, permissions, stays, stayAction }: { data: Room[]; currency: string; from: string; to: string; setPlanner: (value: { from: string; to: string }) => void; search: () => void; canRelease: boolean; busy: boolean; makeAvailable: (room: Room) => void; permissions: string[]; stays: Reservation[]; stayAction: (stay: Reservation, action: PlanningStayAction) => void }) {
  const days = daysBetween(from, to);
  const can = (permission: string) => permissions.includes(permission);
  const stayOptions = (stay: Reservation) => {
    const options: [PlanningStayAction, string][] = [];
    if (can('folios.view') && stay.folio) options.push(['folio', 'Ouvrir le folio']);
    if (can('reservations.update')) options.push(['move', 'Changer de chambre']);
    if (can('stays.extend')) options.push(['occupants', 'Modifier les occupants']);
    if (stay.stayType === 'OVERNIGHT' && can('stays.extend')) options.push(['extend', 'Prolonger ou raccourcir le séjour']);
    if (can('stays.checkout')) options.push(['check-out', 'Check-out']);
    return options;
  };
  return <>
    <form className="reception-search-row" onSubmit={(event) => { event.preventDefault(); search(); }}>
      <label><span>Du</span><DateInput value={from} onChange={(event) => setPlanner({ from: event.target.value, to })} required /></label>
      <label><span>Au (exclu)</span><DateInput value={to} onChange={(event) => setPlanner({ from, to: event.target.value })} required /></label>
      <button className="reception-button primary">Afficher la période</button>
      <span>Réservations persistées · aucun calendrier fictif</span>
    </form>
    <div className="reception-panel reception-table-panel">
      <div className="reception-panel-heading"><div><p>Inventaire de l’établissement</p><h2>Planning des chambres <small>{data.length}</small></h2></div></div>
      {data.length && days.length ? <div className="reception-planner-wrap"><table className="reception-planner-table">
        <thead><tr><th>Chambre</th>{days.map((day) => <th key={day}><span>{new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(new Date(`${day}T12:00:00`))}</span><strong>{day.slice(8, 10)}/{day.slice(5, 7)}</strong></th>)}</tr></thead>
        <tbody>{data.map((room) => <tr key={room.id}>
          <th scope="row"><strong>{room.number}</strong><small>{room.category} · {roomAvailabilityLabel(room)}</small>{canRelease && !room.currentGuest && room.status !== 'AVAILABLE' && room.status !== 'OUT_OF_SERVICE' && room.technicalStatus === 'OPERATIONAL' && <button type="button" className="reception-button reception-release-room" disabled={busy} onClick={() => makeAvailable(room)}><Check size={12} />Rendre disponible</button>}{room.currentGuest && <><small>Client en séjour : {room.currentGuest}</small>{(() => {
            const stay = stays.find((item) => item.room?.id === room.id);
            const options = stay ? stayOptions(stay) : [];
            return stay && options.length ? <select className="reception-stay-options" aria-label={`Options du séjour en chambre ${room.number}`} value="" disabled={busy} onChange={(event) => { const action = event.target.value as PlanningStayAction; event.target.value = ''; if (action) stayAction(stay, action); }}>
              <option value="">Options du séjour…</option>
              {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select> : null;
          })()}<span className={`reception-room-debt${room.restaurantBilled > 0 ? ' has-debt' : ''}`}><b>Consommations restaurant</b><small>Imputées : {formatMoney(room.restaurantBilled, currency)}</small><small>Solde du séjour : {formatMoney(room.folioBalance, currency)}</small></span></>}
          </th>
          {days.map((day) => {
            const reservation = room.reservations.find((item) => item.checkInDate <= day
              && (item.checkOutDate > day || (item.status === 'CHECKED_IN' && item.stay?.checkedOutAt === null)));
            const starts = reservation?.checkInDate === day;
            const stayedPastPlannedCheckout = Boolean(reservation
              && reservation.status === 'CHECKED_IN'
              && reservation.stay?.checkedOutAt === null
              && reservation.checkOutDate <= day);
            const cellStatus = reservation ? statusLabel(reservation.status) : roomAvailabilityLabel(room);
            return <td key={day}><div className={`reception-planner-cell${reservation ? ` is-booked status-${reservation.status.toLowerCase()}` : ''}${starts ? ' is-start' : ''}`} title={reservation ? `${reservation.reference} · ${statusLabel(reservation.status)} · ${reservation.checkInDate} – ${reservation.checkOutDate}${stayedPastPlannedCheckout ? ' · Client toujours présent jusqu’au check-out' : ''}` : `${room.number} · ${day} · ${cellStatus}`} aria-label={reservation ? `${room.number}, ${day}, ${reservation.reference}, ${statusLabel(reservation.status)}${stayedPastPlannedCheckout ? ', client toujours présent' : ''}` : `${room.number}, ${day}, ${cellStatus}`}>{stayedPastPlannedCheckout ? 'Présent' : starts ? reservation.reference : reservation && day === reservation.checkInDate ? 'Arrivée' : ''}</div></td>;
          })}
        </tr>)}</tbody>
      </table></div> : <EmptyState text={!data.length ? 'Aucune chambre n’est configurée pour cet établissement.' : 'Choisissez une période valide pour afficher le planning.'} />}
    </div>
  </>;
}

function CommissionEditFields({ form, setForm, currency, eligible }: {
  form: ReservationEditForm;
  setForm: (value: ReservationEditForm) => void;
  currency: string;
  eligible: boolean;
}) {
  if (form.fromSalesAgent || !(form.commissionPaid || eligible)) return null;
  return <>
    <label className="reception-checkbox"><input type="checkbox" checked={form.includeCommission} disabled={form.commissionPaid} onChange={(event) => setForm({ ...form, includeCommission: event.target.checked })} /><span>{form.commissionPaid ? 'Commission déjà versée depuis la caisse' : `Verser la commission depuis la caisse (${formatInputMoney(Number(REFERRAL_COMMISSION_XAF), currency)})`}</span></label>
    {form.includeCommission && <><label><span>Nom de la personne qui a apporté le client</span><input value={form.commissionRecipientName} onChange={(event) => setForm({ ...form, commissionRecipientName: event.target.value })} required={!form.commissionPaid} minLength={2} maxLength={70} /></label><label><span>Téléphone de cette personne</span><input type="tel" value={form.commissionRecipientPhone} onChange={(event) => setForm({ ...form, commissionRecipientPhone: event.target.value })} required={!form.commissionPaid} minLength={6} maxLength={25} /></label></>}
  </>;
}

function ReservationEditDialog({ data, form, setForm, clients, rooms, currency, close, submit }: {
  data: EditingReservation;
  form: ReservationEditForm;
  setForm: (value: ReservationEditForm) => void;
  clients: Client[];
  rooms: Room[];
  currency: string;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { reservation, mode } = data;
  const titles = {
    update: 'Modifier la réservation',
    extend: 'Prolonger ou raccourcir le séjour',
    occupants: 'Gérer les occupants',
    'assign-room': 'Attribuer une chambre',
  };
  const selectedRoom = rooms.find((room) => room.id === form.roomId) ?? null;
  const roomAvailable = Boolean(selectedRoom) || Boolean(form.roomId && reservation.room?.id === form.roomId);
  const periodFrom = form.checkInDate || reservation.checkInDate;
  const periodTo = form.checkOutDate || reservation.checkOutDate;
  const unavailableRoomIds = new Set(rooms.filter((room) =>
    room.hasOpenHousekeepingTask
    || room.status === 'OUT_OF_SERVICE'
    || room.reservations.some((item) => item.id !== reservation.id && dateRangesOverlap(item.checkInDate, item.checkOutDate, periodFrom, periodTo)),
  ).map((room) => room.id));
  const roomOptionState = (room: Room) => unavailableRoomIds.has(room.id) && room.id !== reservation.room?.id ? ' · indisponible' : '';
  const stayType = mode === 'update' ? form.stayType : reservation.stayType;
  const outsideRateRange = Boolean(
    (mode === 'update' || mode === 'assign-room')
    && stayType === 'OVERNIGHT'
    && selectedRoom
    && form.agreedRate
    && isRateOutsideRange(form.agreedRate, selectedRoom.nightlyRateMin, selectedRoom.nightlyRateMax),
  );
  const editNights = Math.max(nightsBetween(form.checkInDate, form.checkOutDate), 1);
  const bonusAmount = mode === 'update' && stayType === 'OVERNIGHT' && selectedRoom
    ? receptionistBonusEntitlement(form.agreedRate, selectedRoom.nightlyRateMax)
    : 0;
  const billingLocked = mode === 'update' && reservationBillingLocked(reservation);
  const completed = mode === 'update' && reservation.status === 'CHECKED_OUT';
  const commissionActionable = !form.commissionPaid && !form.fromSalesAgent && reservation.stayType === 'OVERNIGHT' && Boolean(reservation.room);
  return <div className="reception-modal-backdrop" role="presentation"><form className="reception-modal reception-edit-modal" role="dialog" aria-modal="true" aria-labelledby="reception-edit-title" onSubmit={submit}><div className="reception-modal-head"><div><p>{reservation.reference} · {reservation.room ? `chambre ${reservation.room.number}` : 'sans chambre'}</p><h2 id="reception-edit-title">{completed ? 'Corriger la réservation terminée' : titles[mode]}</h2></div><button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    {mode === 'update' && billingLocked && !completed && <>
      <div className="reception-alert is-info" role="alert"><ShieldAlert size={17} />Une facture ou un paiement existe déjà : la réservation et la facture ne peuvent plus être modifiées. Seule la commission peut encore être activée, prélevée sur votre caisse.</div>
      <CommissionEditFields form={form} setForm={setForm} currency={currency} eligible={reservation.stayType === 'OVERNIGHT' && Boolean(reservation.room)} />
      {!commissionActionable && !form.commissionPaid && <p className="reception-note">Cette réservation ne peut pas recevoir de commission en caisse (sieste, commerciale associée ou chambre non attribuée).</p>}
    </>}
    {mode === 'update' && !billingLocked && !completed && <>
      <label><span>Client</span><select value={form.clientId} onChange={(event) => setForm({ ...form, clientId: event.target.value })} required>{!clients.some((item) => item.id === reservation.client.id) && <option value={reservation.client.id}>{reservation.client.name}</option>}{clients.map((client) => <option value={client.id} key={client.id}>{client.name}{client.phone ? ` · ${client.phone}` : ''}</option>)}</select></label>
      <label><span>Type de séjour</span><select value={form.stayType} onChange={(event) => setForm({ ...form, stayType: event.target.value as 'SIESTA' | 'OVERNIGHT', agreedRate: selectedRoom ? (event.target.value === 'OVERNIGHT' ? selectedRoom.nightlyRateMin : (selectedRoom.siestaRateMin ?? '')) : '', rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' })}><option value="OVERNIGHT">Nuitée(s)</option><option value="SIESTA">Sieste · durée fixe 3 h 30</option></select></label>
      <div className="reception-edit-dates"><label><span>Date d’arrivée</span><DateInput value={form.checkInDate} onChange={(event) => setForm({ ...form, checkInDate: event.target.value })} required /></label>{stayType === 'OVERNIGHT'
        ? <label><span>Date de départ</span><DateInput value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} required /></label>
        : <label><span>Heure prévue d’arrivée</span><input type="time" value={form.checkInTime} onChange={(event) => setForm({ ...form, checkInTime: event.target.value })} required /></label>}</div>
      <label><span>Chambre</span><select value={form.roomId} onChange={(event) => {
        const room = rooms.find((item) => item.id === event.target.value);
        setForm({ ...form, roomId: event.target.value, agreedRate: room ? (stayType === 'OVERNIGHT' ? room.nightlyRateMin : (room.siestaRateMin ?? '')) : '', rateReason: '', includeReceptionistBonus: false, receptionistBonusReason: '' });
      }} required={Boolean(reservation.room)}><option value="">{reservation.room ? 'Choisir une chambre' : 'Attribuer plus tard'}</option>{reservation.room && !rooms.some((room) => room.id === reservation.room!.id) && <option value={reservation.room.id}>Chambre {reservation.room.number} · sélection actuelle</option>}{rooms.map((room) => <option value={room.id} key={room.id} disabled={unavailableRoomIds.has(room.id) && room.id !== reservation.room?.id}>{room.number} · {room.category}{roomOptionState(room)}</option>)}</select>{Boolean(form.roomId) && !roomAvailable && <small>La chambre actuelle n’est pas validée comme disponible pour les nouvelles dates.</small>}</label>
      {form.roomId && <label><span>{stayType === 'SIESTA' ? `Prix de sieste (${currency})` : `Tarif chambre par nuit (${currency})`}</span><input type="number" min="0.01" step="0.01" value={form.agreedRate} onChange={(event) => setForm({ ...form, agreedRate: event.target.value })} />{stayType === 'OVERNIGHT' && selectedRoom && <small>Tarif chambre : {roomNightlyRateLabel(selectedRoom, currency)}</small>}</label>}
      {form.roomId && stayType === 'OVERNIGHT' && <>
        <label className="reception-checkbox"><input type="checkbox" checked={form.includeBreakfast} onChange={(event) => setForm({ ...form, includeBreakfast: event.target.checked, breakfastDays: event.target.checked ? editNights : form.breakfastDays })} /><span>Associer le petit-déjeuner à la chambre</span></label>
        {form.includeBreakfast && <><label><span>Nombre de jours de petit-déjeuner</span><select value={Math.min(form.breakfastDays, editNights)} onChange={(event) => setForm({ ...form, breakfastDays: Number(event.target.value) })}>{Array.from({ length: editNights }, (_, index) => index + 1).map((day) => <option value={day} key={day}>{day} jour{day > 1 ? 's' : ''}</option>)}</select></label><label><span>Nom du petit-déjeuner</span><input value={form.breakfastName} onChange={(event) => setForm({ ...form, breakfastName: event.target.value })} required minLength={2} maxLength={160} /></label></>}
      </>}
      {!form.commissionPaid && <>
        <label className="reception-checkbox"><input type="checkbox" checked={form.fromSalesAgent} onChange={(event) => setForm({ ...form, fromSalesAgent: event.target.checked, ...(event.target.checked ? { includeCommission: false } : {}) })} /><span>Client amené par une commerciale</span></label>
        {form.fromSalesAgent && <><label><span>Nom de la commerciale</span><input value={form.salesAgentName} onChange={(event) => setForm({ ...form, salesAgentName: event.target.value })} required minLength={2} maxLength={70} /></label><label><span>Téléphone de la commerciale</span><input type="tel" value={form.salesAgentPhone} onChange={(event) => setForm({ ...form, salesAgentPhone: event.target.value })} required minLength={6} maxLength={25} /></label></>}
      </>}
      <CommissionEditFields form={form} setForm={setForm} currency={currency} eligible={Boolean(form.roomId && stayType === 'OVERNIGHT')} />
      {bonusAmount > 0 && <>
        <label className="reception-checkbox"><input type="checkbox" checked={form.includeReceptionistBonus} onChange={(event) => setForm({ ...form, includeReceptionistBonus: event.target.checked, receptionistBonusReason: event.target.checked ? '' : form.receptionistBonusReason })} /><span>Accorder le bonus logement au réceptionniste ({formatInputMoney(String(bonusAmount), currency)})</span></label>
        {!form.includeReceptionistBonus && <label><span>Motif de la dérogation au bonus</span><input type="text" maxLength={500} value={form.receptionistBonusReason} onChange={(event) => setForm({ ...form, receptionistBonusReason: event.target.value })} required /></label>}
      </>}
    </>}
    {completed && <>
      <div className="reception-alert is-info" role="alert"><ShieldAlert size={17} />Séjour terminé : le client, les occupants, la commerciale et la commission restent modifiables. Si les nuits ou le tarif changent, la facture est corrigée avec le nouveau total et le trop-perçu sort de votre caisse.</div>
      <label><span>Client</span><select value={form.clientId} onChange={(event) => setForm({ ...form, clientId: event.target.value })} required>{!clients.some((item) => item.id === reservation.client.id) && <option value={reservation.client.id}>{reservation.client.name}</option>}{clients.map((client) => <option value={client.id} key={client.id}>{client.name}{client.phone ? ` · ${client.phone}` : ''}</option>)}</select></label>
      <div className="reception-edit-dates"><label><span>Date d’arrivée</span><input value={reservation.checkInDate} disabled /></label>{reservation.stayType === 'OVERNIGHT'
        ? <label><span>Date de départ</span><DateInput value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} required /></label>
        : <label><span>Type de séjour</span><input value="Sieste" disabled /></label>}</div>
      <p className="reception-note">Chambre {reservation.room ? `${reservation.room.number} · ${reservation.room.category}` : 'non attribuée'} · type {reservation.stayType === 'OVERNIGHT' ? 'nuitée(s)' : 'sieste'} : ces informations ne sont plus modifiables après le départ.</p>
      {reservation.stayType === 'OVERNIGHT' && <label><span>Tarif chambre par nuit ({currency})</span><input type="number" min="0.01" step="0.01" value={form.agreedRate} onChange={(event) => setForm({ ...form, agreedRate: event.target.value })} /><small>Le nombre de nuits suit les dates ; la facture sera recalculée.</small></label>}
      {!form.commissionPaid && <>
        <label className="reception-checkbox"><input type="checkbox" checked={form.fromSalesAgent} onChange={(event) => setForm({ ...form, fromSalesAgent: event.target.checked, ...(event.target.checked ? { includeCommission: false } : {}) })} /><span>Client amené par une commerciale</span></label>
        {form.fromSalesAgent && <><label><span>Nom de la commerciale</span><input value={form.salesAgentName} onChange={(event) => setForm({ ...form, salesAgentName: event.target.value })} required minLength={2} maxLength={70} /></label><label><span>Téléphone de la commerciale</span><input type="tel" value={form.salesAgentPhone} onChange={(event) => setForm({ ...form, salesAgentPhone: event.target.value })} required minLength={6} maxLength={25} /></label></>}
      </>}
      <CommissionEditFields form={form} setForm={setForm} currency={currency} eligible={reservation.stayType === 'OVERNIGHT' && Boolean(reservation.room)} />
    </>}
    {mode === 'assign-room' && <>
      <label><span>Chambre disponible</span><select value={form.roomId} onChange={(event) => {
        const room = rooms.find((item) => item.id === event.target.value);
        setForm({ ...form, roomId: event.target.value, agreedRate: room && reservation.stayType === 'OVERNIGHT' ? room.nightlyRateMin : '', rateReason: '' });
      }} required><option value="">Choisir une chambre</option>{rooms.map((room) => <option value={room.id} key={room.id} disabled={unavailableRoomIds.has(room.id)}>{room.number} · {room.category}{roomOptionState(room)}{reservation.stayType === 'OVERNIGHT' ? ` · ${roomNightlyRateLabel(room, currency)}` : ''}</option>)}</select></label>
      <label><span>{reservation.stayType === 'SIESTA' ? `Prix convenu (${currency})` : `Tarif chambre par nuit (${currency})`}</span><input type="number" min="0.01" step="0.01" value={form.agreedRate} onChange={(event) => setForm({ ...form, agreedRate: event.target.value })} required /><small>{reservation.stayType === 'SIESTA' ? 'Montant total de la sieste.' : selectedRoom ? `Tarif chambre : ${roomNightlyRateLabel(selectedRoom, currency)}${selectedRoom.optionalMeal ? `. ${selectedRoom.optionalMeal.name} en option : ${formatInputMoney(selectedRoom.optionalMeal.price, currency)}.` : ''}` : 'Le tarif sera appliqué au folio.'}</small></label>
    </>}
    {(mode === 'update' || mode === 'assign-room') && stayType === 'OVERNIGHT' && <label><span>Justification du tarif spécial</span><input type="text" maxLength={500} value={form.rateReason} onChange={(event) => setForm({ ...form, rateReason: event.target.value })} required={outsideRateRange} placeholder="À renseigner si le tarif sort de la fourchette" /></label>}
    {mode !== 'extend' && <div className="reception-edit-dates"><label><span>Adultes</span><input type="number" min={1} value={form.adults} onChange={(event) => setForm({ ...form, adults: Number(event.target.value) })} required /></label><label><span>Enfants</span><input type="number" min={0} value={form.children} onChange={(event) => setForm({ ...form, children: Number(event.target.value) })} required /></label></div>}
    {mode === 'extend' && <label><span>Nouvelle date de départ</span><DateInput min={reservation.checkInDate} value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} required /><small>{form.checkOutDate && form.checkOutDate < reservation.checkOutDate ? 'Date antérieure : le séjour est raccourci, le folio est recalculé et le trop-perçu éventuel sort de votre caisse.' : 'Date postérieure : l’hébergement supplémentaire sera ajouté au folio au tarif déjà appliqué.'}</small></label>}
    <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={close}>Annuler</button><button className="reception-button primary" disabled={(billingLocked && !completed && (!form.includeCommission || !commissionActionable)) || (mode === 'assign-room' && (!form.roomId || Number(form.agreedRate) <= 0)) || (mode === 'update' && !billingLocked && !completed && Boolean(reservation.room) && !form.roomId)}>{completed ? 'Enregistrer la correction' : billingLocked ? 'Verser la commission' : mode === 'extend' ? 'Enregistrer la date de départ' : mode === 'occupants' ? 'Enregistrer les occupants' : mode === 'assign-room' ? 'Attribuer la chambre' : 'Enregistrer les modifications'}</button></div>
  </form></div>;
}

function PresenceCheck({ room, checked, onChange }: { room?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="reception-checkout-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>Je me suis rendu(e) à la chambre {room ?? ''} ou j’ai reçu la clé : <strong>le client est bien parti</strong>.</span></label>;
}

function CheckoutDialog({ reservation, currency, timezone, allowBalance, close, openFolio, confirm }: {
  reservation: Reservation;
  currency: string;
  timezone: string;
  allowBalance: boolean;
  close: () => void;
  openFolio: () => void;
  confirm: () => void;
}) {
  const [left, setLeft] = useState(false);
  const [early, setEarly] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const end = reservation.stay?.expectedCheckOutAt ?? reservation.plannedCheckOutAt;
  const minutesLeft = end ? Math.ceil((Date.parse(end) - openedAt) / 60_000) : 0;
  const isEarly = minutesLeft > 0;
  const balance = Number(reservation.folio?.balance ?? 0);
  // Le départ avec solde est autorisé : un justificatif est demandé à la validation.
  void allowBalance;
  const blocker = null as string | null;
  const duration = minutesLeft >= 60 ? `${Math.floor(minutesLeft / 60)} h ${String(minutesLeft % 60).padStart(2, '0')}` : `${minutesLeft} min`;
  return <div className="reception-modal-backdrop" role="presentation">
    <div className="reception-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
      <div className="reception-modal-head">
        <div><p>{reservation.reference} · Sieste</p><h2 id="checkout-title">Départ de {reservation.client.name} · chambre {reservation.room?.number ?? '—'}</h2></div>
        <button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button>
      </div>
      <div className="reception-alert is-error" role="alert"><ShieldAlert size={17} />Vérifiez avant d’agir : le check-out clôture le séjour et remet la chambre à la vente, même si le client est encore dedans.</div>
      {isEarly && <div className="reception-alert is-info"><ShieldAlert size={17} />La sieste n’est pas terminée : il reste {duration} (fin prévue {end ? formatDateTime(end, timezone) : '—'}).</div>}
      {blocker
        ? <p>{blocker}</p>
        : <>
          {!reservation.folio?.invoiceNumber && <p>La facture sera émise à la validation du départ.</p>}
          {balance > 0 && <div className="reception-alert is-info"><ShieldAlert size={17} />Solde restant : {formatMoney(reservation.folio?.balance ?? 0, currency)}. Le départ est possible ; un justificatif vous sera demandé et sera signalé à l’administrateur et au propriétaire.</div>}
          <PresenceCheck room={reservation.room?.number} checked={left} onChange={setLeft} />
          {isEarly && <label className="reception-checkout-check"><input type="checkbox" checked={early} onChange={(event) => setEarly(event.target.checked)} /><span>Le client confirme qu’il libère la chambre <strong>avant la fin prévue</strong>.</span></label>}
        </>}
      <div className="reception-modal-actions">
        <button type="button" className="reception-button" onClick={close}>Annuler</button>
        {blocker
          ? <button type="button" className="reception-button primary" onClick={openFolio}>Ouvrir le folio</button>
          : <button type="button" className="reception-button primary" disabled={!left || (isEarly && !early)} onClick={confirm}>Valider le départ</button>}
      </div>
    </div>
  </div>;
}

function LateCheckoutDialog({ reservation, form, setForm, currency, today, canExtend, close, submit }: {
  reservation: Reservation;
  form: LateCheckoutFormState;
  setForm: (value: LateCheckoutFormState) => void;
  currency: string;
  today: string;
  canExtend: boolean;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const nightlyRate = reservation.nightlyRateInput ?? reservation.nightlyRate;
  const addedNights = Math.max(0, Math.round((Date.parse(form.checkOutDate) - Date.parse(reservation.checkOutDate)) / 86_400_000) || 0);
  return <div className="reception-modal-backdrop" role="presentation">
    <form className="reception-modal reception-edit-modal reception-late-checkout-modal" role="dialog" aria-modal="true" aria-labelledby="late-checkout-title" onSubmit={submit}>
      <div className="reception-modal-head">
        <div><p>{reservation.reference} · {reservation.room ? `chambre ${reservation.room.number}` : 'sans chambre'}</p><h2 id="late-checkout-title">Départ après l’heure prévue</h2></div>
        <button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button>
      </div>
      <p>Choisissez comment traiter le dépassement. Tout supplément sera ajouté au folio et devra être encaissé.</p>
      <div className="reception-late-checkout-options">
        <label className={form.decision === 'next_night' ? 'is-selected' : ''}>
          <input type="radio" name="lateCheckoutDecision" checked={form.decision === 'next_night'} onChange={() => setForm({ ...form, decision: 'next_night' })} />
          <span>Facturer la nuitée suivante<small>{formatMoney(nightlyRate, currency)}</small></span>
        </label>
        {canExtend && <label className={form.decision === 'extend' ? 'is-selected' : ''}>
          <input type="radio" name="lateCheckoutDecision" checked={form.decision === 'extend'} onChange={() => setForm({ ...form, decision: 'extend' })} />
          <span>Prolonger le séjour et facturer la chambre<small>Le client reste en chambre · {formatMoney(nightlyRate, currency)} la nuit</small></span>
        </label>}
        <label className={form.decision === 'fine_agreement' ? 'is-selected' : ''}>
          <input type="radio" name="lateCheckoutDecision" checked={form.decision === 'fine_agreement'} onChange={() => setForm({ ...form, decision: 'fine_agreement' })} />
          <span>Amende ou entente avec le client<small>Montant libre, justification obligatoire</small></span>
        </label>
      </div>
      {form.decision === 'extend' && <label><span>Nouvelle date de départ</span><DateInput min={firstExtensionDate(reservation.checkOutDate, today)} value={form.checkOutDate} onChange={(event) => setForm({ ...form, checkOutDate: event.target.value })} required /><small>{addedNights} nuit{addedNights > 1 ? 's' : ''} ajoutée{addedNights > 1 ? 's' : ''} au folio : {formatMoney(String(Number(nightlyRate) * addedNights), currency)}.</small></label>}
      {form.decision === 'fine_agreement' && <>
        <label><span>Montant à ajouter ({currency})</span><input type="number" min="0" max="99999999.99" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} required /><small>Un montant de 0 est autorisé pour une entente sans frais.</small></label>
        <label><span>Justification de l’amende ou de l’entente</span><textarea rows={3} minLength={8} maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} required /></label>
      </>}
      <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={close}>Annuler</button><button type="submit" className="reception-button primary">{form.decision === 'extend' ? 'Prolonger et facturer' : 'Confirmer et poursuivre'}</button></div>
    </form>
  </div>;
}

function CashSection({
  sessions,
  current,
  reports,
  openingAmount,
  setOpeningAmount,
  countedAmount,
  setCountedAmount,
  shiftType,
  setShiftType,
  recordExpense,
  updateExpense,
  deleteExpense,
  incidentNotes,
  setIncidentNotes,
  handoverNotes,
  setHandoverNotes,
  paymentMethods,
  collectPrior,
  payCommission,
  open,
  close,
  viewReport,
  currency,
  timezone,
}: {
  sessions: CashSession[];
  current: Overview['cashSession'];
  reports: ShiftReport[];
  openingAmount: string;
  setOpeningAmount: (value: string) => void;
  countedAmount: string;
  setCountedAmount: (value: string) => void;
  shiftType: ShiftReport['shiftType'];
  setShiftType: (value: ShiftReport['shiftType']) => void;
  recordExpense: (input: { description: string; amount: string; paymentMethodId: string }) => Promise<boolean>;
  updateExpense: (id: string, input: { description: string; amount: string; paymentMethodId: string }) => Promise<boolean>;
  deleteExpense: (id: string) => Promise<boolean>;
  incidentNotes: string;
  setIncidentNotes: (value: string) => void;
  handoverNotes: string;
  setHandoverNotes: (value: string) => void;
  paymentMethods: PaymentMethod[];
  collectPrior: ((input: PriorPaymentInput) => Promise<boolean>) | null;
  payCommission: ((input: GroupedCommissionInput) => Promise<boolean>) | null;
  open: (event: FormEvent<HTMLFormElement>) => void;
  close: (session: CashSession, report: ShiftReportCloseInput) => void;
  viewReport: (report: ShiftReport) => void;
  currency: string;
  timezone: string;
}) {
  const currentSession = sessions.find((session) => session.status === 'OPEN') ?? null;
  const cashMethod = paymentMethods.find((method) => method.code === 'CASH');
  const cashReceived = currentSession?.paymentsByMethod.find((method) => method.code === 'CASH')?.amount ?? '0.00';
  const currentExpectedCash = currentSession ? Number(currentSession.expectedCash) : 0;
  // Les plus récentes d'abord : la session range déjà ses transactions de la plus récente à la plus ancienne.
  const sessionExpenses = currentSession?.transactions.filter((payment) => payment.description?.startsWith(cashExpensePrefix) && Number(payment.amount) < 0) ?? [];

  return <div className="reception-cash-page">
    {!current ? <form className="reception-cash-open reception-panel" onSubmit={open}><div><p>Session personnelle</p><h2>Ouvrir ma caisse</h2><small>Une seule session ouverte par réceptionniste et établissement.</small>{collectPrior && <small>Ouvrez la caisse pour encaisser une réservation antérieure.</small>}</div><label><span>Fonds initial ({currency})</span><input type="number" min="0" step="0.01" value={openingAmount} onChange={(event) => setOpeningAmount(event.target.value)} required /></label><button className="reception-button primary">Ouvrir la session</button></form> : <section className="reception-panel reception-cash-current">
      <div className="reception-panel-heading"><div><p>Session ouverte depuis {formatDateTime(current.openedAt, timezone)}</p><h2>Votre caisse</h2></div><StatusBadge value="OPEN" /></div>
      <div className="reception-folio-totals"><div><span>Fonds initial</span><strong>{formatMoney(current.openingAmount, currency)}</strong></div><div><span>Espèces disponibles</span><strong>{formatMoney(currentSession ? Number(currentSession.openingAmount) + Number(cashReceived) : Number(current.openingAmount), currency)}</strong></div><div><span>Total des règlements</span><strong>{formatMoney(currentSession?.paymentsByMethod.reduce((sum, method) => sum + Number(method.amount), 0) ?? 0, currency)}</strong></div></div>
      <div className="reception-cash-methods">{currentSession?.paymentsByMethod.map((method) => <div key={method.code}><span>{method.name}</span><strong>{formatMoney(method.amount, currency)}</strong></div>)}</div>
      {collectPrior && <PriorPaymentForm methods={paymentMethods} currency={currency} submit={collectPrior} />}
      {payCommission && <GroupedCommissionForm currency={currency} submit={payCommission} />}
      <CashExpensePanel methods={paymentMethods} defaultMethodId={cashMethod?.id ?? paymentMethods[0]?.id ?? ''} expenses={sessionExpenses} currency={currency} timezone={timezone} submit={recordExpense} update={updateExpense} remove={deleteExpense} />
      <form className="reception-close-form reception-shift-close-form" onSubmit={(event) => {
        event.preventDefault();
        if (currentSession) close(currentSession, {
          shiftType,
          incidentNotes,
          handoverNotes,
          expenses: [],
        });
      }}>
        <div className="reception-shift-report-intro">
          <div><p>Rapport obligatoire de fin de service</p><h3>Clôture et passation</h3></div>
          <small>Le rapport inclura automatiquement vos opérations, les encaissements, l’état des chambres et les folios ouverts. Les dépenses déjà enregistrées sont reprises dans le rapport et ont déjà réduit le théorique de caisse.</small>
        </div>
        <div className="reception-shift-close-fields">
          <label><span>Service</span><select value={shiftType} onChange={(event) => setShiftType(event.target.value === 'NIGHT' ? 'NIGHT' : 'DAY')} required><option value="DAY">Jour · 08 h–18 h</option><option value="NIGHT">Nuit · 18 h–08 h</option></select></label>
          <label><span>Espèces comptées ({currency})</span><input type="number" min="0" step="0.01" value={countedAmount} onChange={(event) => setCountedAmount(event.target.value)} required /></label>
          <div className="reception-shift-cash-preview"><span>Théorique actuel (XAF)</span><strong>{formatMoney(currentExpectedCash, currency)}</strong>{currency !== 'XAF' && <small>Les montants saisis sont convertis automatiquement en XAF.</small>}</div>
        </div>
        <label className="reception-shift-notes"><span>Incidents et observations</span><textarea value={incidentNotes} onChange={(event) => setIncidentNotes(event.target.value)} maxLength={2000} rows={3} /></label>
        <label className="reception-shift-notes"><span>Consignes à la relève</span><textarea value={handoverNotes} onChange={(event) => setHandoverNotes(event.target.value)} maxLength={2000} rows={3} /></label>
        <button className="reception-button danger" disabled={!currentSession}>Clôturer la caisse et enregistrer le rapport</button>
      </form>
    </section>}
    <div className="reception-panel reception-table-panel"><div className="reception-panel-heading"><div><p>Session ouverte</p><h2>Transactions de ma caisse</h2></div><CreditCard size={18} /></div>{currentSession && currentSession.transactions.length ? <CardTable><table className="reception-table"><thead><tr><th>Date</th><th>Réservation</th><th>Client</th><th>Moyen</th><th>Libellé / réf.</th><th>Montant</th></tr></thead><tbody>{currentSession.transactions.map((payment) => <tr key={payment.id}><td>{formatDateTime(payment.createdAt, timezone)}</td><td>{payment.reservationReference ?? (payment.description?.startsWith(priorPaymentPrefix) ? 'Réservation antérieure' : 'Paiement direct')}</td><td>{payment.commissionRecipientName ?? payment.clientName ?? '—'}{payment.description?.startsWith('Commission') && payment.commissionRecipientPhone && <small>{payment.commissionRecipientPhone}</small>}</td><td>{payment.method}</td><td>{payment.description || payment.reference || '—'}</td><td><strong>{formatMoney(payment.amount, currency)}</strong></td></tr>)}</tbody></table></CardTable> : <EmptyState text={currentSession ? 'Aucune transaction sur cette session.' : 'Aucune session ouverte.'} />}<p className="reception-note">Aucune transaction validée ne peut être modifiée ni supprimée ; les corrections passent par une opération autorisée et journalisée.</p></div>
    <div className="reception-panel reception-table-panel"><div className="reception-panel-heading"><div><p>Historique personnel</p><h2>Rapports de service</h2></div></div>{reports.length ? <CardTable><table className="reception-table"><thead><tr><th>Service</th><th>Période</th><th>Réceptionniste</th><th>Clients réservés</th><th>Factures soldées</th><th>Écart de caisse</th><th></th></tr></thead><tbody>{reports.map((report) => { const rooms = [...new Set(report.summary.reservations?.clients.flatMap((client) => client.rooms ?? []) ?? [])]; return <tr key={report.id}><td>{report.shiftType === 'DAY' ? 'Jour' : 'Nuit'}</td><td>{formatDateTime(report.startedAt, timezone)} – {formatDateTime(report.endedAt, timezone)}</td><td>{report.user.name}</td><td>{report.summary.reservations?.clientsCount ?? '—'}<small>{report.summary.reservations ? `${report.summary.reservations.paidClients} payés · ${report.summary.reservations.unpaidClients} non payés` : 'Ancien rapport'}</small>{rooms.length > 0 && <small>Chambres : {rooms.join(', ')}</small>}</td><td>{report.summary.invoicesSettled?.count ?? '—'}</td><td>{formatMoney(report.summary.cash.variance, currency)}</td><td><button className="reception-button" type="button" onClick={() => viewReport(report)}>Voir / PDF</button></td></tr>; })}</tbody></table></CardTable> : <EmptyState text="Aucun rapport de service enregistré." />}</div>
    <div className="reception-panel reception-table-panel"><div className="reception-panel-heading"><div><p>Historique personnel</p><h2>Sessions précédentes</h2></div></div>{sessions.filter((session) => session.status === 'CLOSED').length ? <CardTable><table className="reception-table"><thead><tr><th>Ouverture · date et heure</th><th>Fonds initial</th><th>Espèces théoriques</th><th>Comptées</th><th>Écart</th></tr></thead><tbody>{sessions.filter((session) => session.status === 'CLOSED').map((session) => <tr key={session.id}><td>{formatDateTime(session.openedAt, timezone)}</td><td>{formatMoney(session.openingAmount, currency)}</td><td>{formatMoney(session.expectedCash, currency)}</td><td>{session.countedAmount ? formatMoney(session.countedAmount, currency) : '—'}</td><td className={session.variance && session.variance !== '0.00' ? 'is-variance' : ''}>{session.variance ? formatMoney(session.variance, currency) : formatMoney(0, currency)}</td></tr>)}</tbody></table></CardTable> : <EmptyState text="Aucune session clôturée." />}</div>
  </div>;
}

/** Saisie d'une dépense de la session : débitée de la caisse aussitôt, la plus récente en tête de liste. */
function CashExpensePanel({ methods, defaultMethodId, expenses, currency, timezone, submit, update, remove }: {
  methods: PaymentMethod[];
  defaultMethodId: string;
  expenses: { id: string; amount: string; method: string; methodId: string; description: string | null; createdAt: string }[];
  currency: string;
  timezone: string;
  submit: (input: { description: string; amount: string; paymentMethodId: string }) => Promise<boolean>;
  update: (id: string, input: { description: string; amount: string; paymentMethodId: string }) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
}) {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [methodId, setMethodId] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const selectedMethod = methodId || defaultMethodId;
  const labelOf = (value: string | null) => value?.replace(/^Dépense de caisse\s*·\s*/, '') ?? 'Dépense';

  function reset() { setDescription(''); setAmount(''); setMethodId(''); setEditingId(null); }

  function edit(expense: (typeof expenses)[number]) {
    setEditingId(expense.id);
    setDescription(labelOf(expense.description));
    setAmount(String(Math.abs(Number(expense.amount))));
    setMethodId(expense.methodId);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedMethod) return;
    const payload = { description: description.trim(), amount, paymentMethodId: selectedMethod };
    if (!window.confirm(editingId
      ? `Modifier la dépense : « ${payload.description} » à ${formatInputMoney(amount, currency)} ? Le solde de la caisse sera recalculé.`
      : `Enregistrer la dépense « ${payload.description} » de ${formatInputMoney(amount, currency)} ? Elle sera déduite de votre caisse.`)) return;
    setSending(true);
    const saved = editingId ? await update(editingId, payload) : await submit(payload);
    setSending(false);
    if (saved) reset();
  }

  async function removeOne(id: string) {
    setSending(true);
    const removed = await remove(id);
    setSending(false);
    if (removed && editingId === id) reset();
  }

  return <div className="reception-shift-expenses">
    <div className="reception-shift-subheading"><div><strong>Dépenses de la session</strong><small>Chaque dépense est déduite de la caisse dès son enregistrement et reprise dans le rapport de service.</small></div></div>
    <form className="reception-shift-expense-row" onSubmit={(event) => void send(event)}>
      <label><span>Désignation</span><input value={description} onChange={(event) => setDescription(event.target.value)} minLength={2} maxLength={150} required /></label>
      <label><span>Montant ({currency})</span><input type="number" value={amount} onChange={(event) => setAmount(event.target.value)} min="0.01" step="0.01" max="99999999.99" required /></label>
      <label><span>Payée par</span><select value={selectedMethod} onChange={(event) => setMethodId(event.target.value)} required><option value="">Choisir…</option>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label>
      <button className="reception-button primary" disabled={sending || !methods.length}>{editingId ? 'Enregistrer la modification' : <><Plus size={14} /> Ajouter la dépense</>}</button>
      {editingId && <button type="button" className="reception-button" onClick={reset} disabled={sending}>Annuler</button>}
    </form>
    {!methods.length && <p className="reception-note">Aucun moyen de paiement actif : configurez-en un avant de saisir des dépenses.</p>}
    {expenses.length > 0 && <div className="reception-cash-methods">{expenses.map((expense) => <div key={expense.id}><span>{labelOf(expense.description)} · {expense.method} · {formatDateTime(expense.createdAt, timezone)}</span><strong>{formatMoney(expense.amount, currency)}</strong><span><button type="button" className="reception-button" onClick={() => edit(expense)} disabled={sending}>Modifier</button> <button type="button" className="reception-button danger" onClick={() => void removeOne(expense.id)} disabled={sending}>Retirer</button></span></div>)}</div>}
  </div>;
}

function ClientCreditPanel({ client, methods, cashOpen, canCollect, currency, timezone, onAdvance }: {
  client: Client;
  methods: PaymentMethod[];
  cashOpen: boolean;
  canCollect: boolean;
  currency: string;
  timezone: string;
  onAdvance: (client: Client, payload: { paymentMethodId: string; amount: string; reference: string }) => void;
}) {
  const [form, setForm] = useState({ paymentMethodId: '', amount: '', reference: '' });
  const credit = client.credit ?? null;
  if (!credit && !canCollect) return null;
  return <section className="reception-panel">
    <div className="reception-panel-heading"><div><p>Encaissements anticipés</p><h2>Acomptes & avoirs</h2></div><Wallet size={18} /></div>
    {credit ? <>
      <p className="reception-note">Avoir disponible : <strong>{formatMoney(credit.total, currency)}</strong> — imputable sur une facture depuis le folio du client.</p>
      {credit.payments.length ? <div className="reception-folio-lines">{credit.payments.map((payment) => <div key={payment.id}><span>{payment.method}<small>{formatDateTime(payment.createdAt, timezone)}{payment.reference ? ` · ${payment.reference}` : ''}{payment.description ? ` · ${payment.description}` : ''}</small></span><strong>{formatMoney(payment.amount, currency)}</strong></div>)}</div> : null}
    </> : <p className="reception-note">Aucun acompte en attente d’imputation.</p>}
    {canCollect && <form className="reception-operation-form" onSubmit={(event) => { event.preventDefault(); onAdvance(client, form); }}>
      {!cashOpen && <p className="reception-note">Ouvrez la caisse pour encaisser un acompte. <button type="button" className="reception-link-button" onClick={() => window.location.hash = '#cash'}>Accéder à la caisse</button></p>}
      <label><span>Montant de l’acompte ({currency})</span><input type="number" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} min="0.01" step="0.01" required /></label>
      <label><span>Moyen de paiement</span><select value={form.paymentMethodId} onChange={(event) => setForm({ ...form, paymentMethodId: event.target.value })} required><option value="">Choisir…</option>{methods.map((method) => <option value={method.id} key={method.id}>{method.name}</option>)}</select></label>
      <label><span>Référence de transaction (facultative)</span><input value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} maxLength={100} /></label>
      <button className="reception-button primary" disabled={!methods.length || !cashOpen}>Encaisser l’acompte</button>
    </form>}
  </section>;
}

function ClientDialog({ data, close, currency, timezone, methods, cashOpen, canCollect, onAdvance }: { data: { client: Client; reservations: Record<string, unknown>[] }; close: () => void; currency: string; timezone: string; methods: PaymentMethod[]; cashOpen: boolean; canCollect: boolean; onAdvance: (client: Client, payload: { paymentMethodId: string; amount: string; reference: string }) => void }) {
  const { client } = data;
  return <div className="reception-modal-backdrop" role="presentation"><section className="reception-modal" role="dialog" aria-modal="true" aria-labelledby="reception-client-title"><div className="reception-modal-head"><div><p>Fiche client</p><h2 id="reception-client-title">{client.name}</h2></div><button className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    <dl className="reception-client-facts">
      <div><dt>Téléphone</dt><dd>{client.phone ?? 'Non renseigné'}</dd></div>
      <div><dt>E-mail</dt><dd>{client.email ?? 'Non renseigné'}</dd></div>
      <div><dt>Nationalité</dt><dd>{client.nationality ?? 'Non renseignée'}</dd></div>
      <div><dt>Adresse</dt><dd>{client.address ?? 'Non renseignée'}</dd></div>
      <div><dt>Pièce d’identité</dt><dd>{client.idType ?? 'Non renseignée'}{client.idNumber ? ` · ${client.idNumber}` : ''}</dd></div>
      <div><dt>Scan de la pièce</dt><dd>{client.idDocument ? <a className="reception-scan-link" href={`/api/reception/clients/${client.id}/document`} target="_blank" rel="noreferrer">Ouvrir le scan · {client.idDocument.name}</a> : 'Aucun scan enregistré'}</dd>{client.idDocument?.uploadedAt && <dd className="reception-note">Déposé par {client.idDocument.uploadedBy ?? '—'} le {formatDateTime(client.idDocument.uploadedAt, timezone)}</dd>}</div>
      <div><dt>Informations</dt><dd>{client.notes ?? '—'}</dd></div>
    </dl>
    <p className="reception-creator-line">Client enregistré par : <strong>{client.createdByName ?? client.creator?.name ?? 'Historique non attribué'}</strong>{client.createdAt ? ` · ${formatDateTime(client.createdAt, timezone)}` : ''}</p>
    <ClientCreditPanel client={client} methods={methods} cashOpen={cashOpen} canCollect={canCollect} currency={currency} timezone={timezone} onAdvance={onAdvance} />
    <h3>Historique des séjours</h3>{data.reservations.length ? <div className="reception-client-history">{data.reservations.map((reservation) => <div key={String(reservation.id)}><strong>{String(reservation.reference)}</strong><span>{formatDate(String(reservation.checkInDate))} – {formatDate(String(reservation.checkOutDate))} · {reservation.room ? `chambre ${String(reservation.room)}` : 'chambre à attribuer'}</span><small>Réservation créée par : {String(reservation.createdByName ?? '—')}{reservation.createdAt ? ` · ${formatDateTime(String(reservation.createdAt), timezone)}` : ''}</small><small>Facturé {formatMoney(String(reservation.billed), currency)} · encaissé {formatMoney(String(reservation.paid), currency)} · dû {formatMoney(String(reservation.balance), currency)}{reservation.invoiceNumber ? ` · facture ${String(reservation.invoiceNumber)}` : ''}</small></div>)}</div> : <EmptyState text="Aucun séjour passé." />}<div className="reception-modal-actions"><button className="reception-button" onClick={close}>Fermer</button></div></section></div>;
}

function ReceiptDialog({ data, close, currency, timezone }: { data: Receipt; close: () => void; currency: string; timezone: string }) {
  return <div className="reception-modal-backdrop" role="presentation"><section className="reception-modal reception-receipt" role="dialog" aria-modal="true" aria-labelledby="reception-receipt-title"><div className="reception-modal-head"><div><p>BLISS HÔTEL · Reçu de paiement</p><h2 id="reception-receipt-title">Paiement enregistré</h2></div><button className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div><div className="reception-receipt-body"><img className="reception-print-logo" src="/logo.png" alt="Logo Bliss Hôtel" onError={(event) => { event.currentTarget.hidden = true; }} /><strong>{data.hotel}</strong><span>Client : {data.client}</span><span>Réservation : {data.reservation}</span>{data.invoiceNumber && <span>Facture : {data.invoiceNumber}</span>}<span>Date et heure : {formatDateTime(data.date, timezone)}</span><span>Moyen : {data.method}</span>{data.reference && <span>Référence de transaction : {data.reference}</span>}<b>{formatMoney(data.amount, currency)}</b>{data.balance !== null && <span>Solde restant après ce règlement : {formatMoney(data.balance, currency)}</span>}</div><div className="reception-modal-actions"><button className="reception-button" onClick={close}>Fermer</button><button className="reception-button primary" onClick={() => window.print()}>Imprimer / enregistrer en PDF</button></div></section></div>;
}

function InvoicePrintDialog({ data, hotelName, timezone, close }: {
  data: Folio;
  hotelName: string;
  timezone: string;
  close: () => void;
}) {
  const invoice = data.invoice;
  if (!invoice) return null;

  return (
    <div className="reception-modal-backdrop reception-invoice-backdrop" role="presentation">
      <section className="reception-modal reception-invoice-dialog" role="dialog" aria-modal="true" aria-labelledby="reception-invoice-title">
        <div className="reception-modal-head">
          <div><p>DOCUMENT PROFESSIONNEL · FORMAT A4</p><h2 id="reception-invoice-title">Facture {invoice.number}</h2></div>
          <button className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button>
        </div>
        <article className="reception-invoice-paper">
          <header className="reception-invoice-brand">
            <img className="reception-print-logo" src="/logo.png" alt="Logo Bliss Hôtel" onError={(event) => { event.currentTarget.hidden = true; }} />
            <strong>{hotelName}</strong>
            <span className="reception-invoice-contact"><b>Tél :</b> +242 06 486 68 62 / 06 731 80 99</span>
            <span className="reception-invoice-contact">E-mail : blisshotel.cg@gmail.com</span>
            <span className="reception-invoice-contact">20, Rue Likouala, Avenue de la paix</span>
            <span className="reception-invoice-contact">RCC : CG-BZV-01-2018-A10-00105</span>
          </header>
          <header className="reception-invoice-title">
            <div><span className="reception-invoice-eyebrow">DOCUMENT DE FACTURATION</span><h3>FACTURE</h3></div>
            <div className="reception-invoice-number"><span>N° FACTURE</span><strong>{invoice.number}</strong><small>Émise le {formatDateTime(invoice.issuedAt, timezone)}</small><small>Caissier : {invoice.cashierName ?? '—'}</small></div>
          </header>
          <div className="reception-invoice-customer">
            <section><span className="reception-invoice-eyebrow">FACTURÉ À</span><strong>{invoice.payerName ?? data.reservation.client.name}</strong><span>{data.reservation.client.name}{data.reservation.client.phone ? ` · ${data.reservation.client.phone}` : ''}</span></section>
            <section><span className="reception-invoice-eyebrow">DÉTAILS DU SÉJOUR</span><strong>Réservation {data.reservation.reference}</strong><span>Chambre {data.reservation.room ?? 'à attribuer'}</span><span>{formatDate(data.reservation.checkInDate)} – {formatDate(data.reservation.checkOutDate)}</span></section>
          </div>
          <div className="reception-invoice-lines">
            <div className="reception-invoice-line-head"><strong>DÉSIGNATION</strong><strong>MONTANT</strong></div>
            {data.lines.map((line) => (
              <div key={line.id}>
                <span>{line.description}</span>
                <strong>{formatMoney(line.amount, invoice.currency)}</strong>
              </div>
            ))}
          </div>
          <div className="reception-invoice-totals">
            <div><span>Total facturé</span><strong>{formatMoney(invoice.totalAmount, invoice.currency)}</strong></div>
            <div><span>Déjà encaissé</span><strong>{formatMoney(data.paid, invoice.currency)}</strong></div>
            <div className={`is-due${Number(data.balance) <= 0 ? ' is-paid' : ''}`}><span>{Number(data.balance) <= 0 ? 'Facture acquittée' : Number(data.paid) > 0 ? 'Solde restant dû' : 'Net à payer'}</span><strong>{formatMoney(data.balance, invoice.currency)}</strong></div>
          </div>
          <div className="reception-invoice-payments">
            <strong>RÈGLEMENTS ENREGISTRÉS</strong>
            {data.payments.length
              ? data.payments.map((payment) => <div key={payment.id}><span>{payment.method} · {formatDateTime(payment.createdAt, timezone)}{payment.reference ? ` · Réf. ${payment.reference}` : ''}</span><b>{formatMoney(payment.amount, invoice.currency)}</b></div>)
              : <span>Aucun règlement enregistré</span>}
          </div>
          <footer>Merci de votre séjour.</footer>
        </article>
        <div className="reception-modal-actions">
          <button className="reception-button" onClick={close}>Fermer</button>
          <button className="reception-button primary" onClick={() => window.print()}>Imprimer / enregistrer en PDF</button>
        </div>
      </section>
    </div>
  );
}

function FolioListSection({ data, filter, setFilter, period, setPeriod, open, openingId, currency, timezone }: {
  data: FolioListItem[];
  filter: string;
  setFilter: (next: string) => void;
  period: 'all' | StatPeriod;
  setPeriod: (next: 'all' | StatPeriod) => void;
  open: (folioId: string) => void;
  openingId: string | null;
  currency: string;
  timezone: string;
}) {
  const filters: [string, string][] = [['all', 'Toutes'], ['unpaid', 'Impayées'], ['partial', 'Partielles'], ['paid', 'Payées'], ['invoiced', 'Facturées']];
  const periodFilters: ['all' | StatPeriod, string][] = [['all', 'Toutes'], ['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']];
  const labels: Record<string, string> = { paid: 'Payée', partial: 'Partielle', unpaid: 'Impayée' };
  const [query, setQuery] = useState('');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const plain = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const wanted = plain(query.trim());
  const shown = wanted ? data.filter((item) => plain([item.reservation.client.name, item.reservation.reference, item.reservation.room ?? '', item.invoice?.number ?? '', item.invoice?.payerName ?? ''].join(' ')).includes(wanted)) : data;
  const groups = [
    { id: 'due', title: 'À encaisser', openByDefault: true, items: shown.filter((item) => item.paymentStatus !== 'paid') },
    { id: 'paid', title: 'Réglées', openByDefault: false, items: shown.filter((item) => item.paymentStatus === 'paid') },
  ].filter((group) => group.items.length);
  const totalDue = shown.reduce((sum, item) => sum + Math.max(Number(item.balance), 0), 0);

  return <>
    <div className="reception-period-filter" role="group" aria-label="Filtres des factures"><span>Filtrer :</span>{filters.map(([value, label]) => <button key={value} type="button" className={`reception-chip${filter === value ? ' is-active' : ''}`} onClick={() => setFilter(value)}>{label}</button>)}</div>
    <div className="reception-period-filter" role="group" aria-label="Période des factures"><span>Période :</span>{periodFilters.map(([value, label]) => <button key={value} type="button" className={`reception-chip${period === value ? ' is-active' : ''}`} onClick={() => setPeriod(value)}>{label}</button>)}</div>
    <div className="reception-search-row">
      <div className="reception-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Client, chambre, référence ou n° de facture" aria-label="Rechercher une facture" /></div>
      <span>{shown.length} folio(s) · reste à encaisser {formatMoney(totalDue, currency)}</span>
    </div>
    {!shown.length ? <div className="reception-panel"><EmptyState text={wanted ? 'Aucun folio ne correspond à la recherche.' : 'Aucun folio pour ce filtre.'} /></div> : <div className="reception-resa">
      {groups.map((group) => {
        const isOpen = toggled[group.id] ?? (group.openByDefault || filter !== 'all' || Boolean(wanted) || groups.length === 1);
        const limit = limits[group.id] ?? RESERVATION_PAGE;
        return <section key={group.id} className="reception-panel reception-resa-group">
          <button type="button" className="reception-resa-group-head" aria-expanded={isOpen} onClick={() => setToggled((current) => ({ ...current, [group.id]: !isOpen }))}>
            <h2>{group.title}</h2><b>{group.items.length}</b><span>{isOpen ? 'Replier' : 'Afficher'}</span>
          </button>
          {isOpen && <ul>
            {group.items.slice(0, limit).map((item) => {
              const itemCurrency = item.invoice?.currency ?? currency;
              const isExpanded = expanded === item.id;
              const due = Number(item.balance);
              const stayLabel = item.reservation.stayType === 'SIESTA' ? 'Sieste · 3 h 30' : `${nightsBetween(item.reservation.checkInDate, item.reservation.checkOutDate)} nuitée(s)`;
              return <li key={item.id} className={`reception-resa-row${isExpanded ? ' is-expanded' : ''}`}>
                <div className={`reception-resa-room${item.reservation.room ? '' : ' is-empty'}`}><small>Ch.</small><strong>{item.reservation.room ?? '—'}</strong></div>
                <div className="reception-resa-client"><strong>{item.reservation.client.name}</strong><small>{item.invoice?.number ?? item.reservation.reference}</small></div>
                <div className="reception-resa-dates"><span>{formatDate(item.reservation.checkInDate)} → {formatDate(item.reservation.checkOutDate)}</span></div>
                <div className="reception-resa-amount">{due > 0 ? <><strong className="is-due">{formatMoney(item.balance, itemCurrency)}</strong><small>à payer sur {formatMoney(item.billed, itemCurrency)}</small></> : <><strong>{formatMoney(item.billed, itemCurrency)}</strong><small>soldé</small></>}</div>
                <div className="reception-resa-status"><span className={`reception-status status-${item.paymentStatus}`}>{labels[item.paymentStatus]}</span></div>
                <div className="reception-resa-actions">
                  <button type="button" className="reception-button primary" disabled={openingId === item.id} onClick={() => open(item.id)}>{openingId === item.id ? 'Ouverture…' : item.invoice && due > 0 ? 'Encaisser' : 'Ouvrir'}</button>
                  <button type="button" className="reception-button" aria-expanded={isExpanded} onClick={() => setExpanded(isExpanded ? null : item.id)}>{isExpanded ? 'Fermer' : 'Détails'}</button>
                </div>
                {isExpanded && <div className="reception-resa-detail"><dl>
                  <div><dt>Référence</dt><dd>{item.reservation.reference}</dd></div>
                  <div><dt>Séjour</dt><dd>{stayLabel}</dd></div>
                  <div><dt>Facturé / encaissé / dû</dt><dd>{formatMoney(item.billed, itemCurrency)} / {formatMoney(item.paid, itemCurrency)} / {formatMoney(item.balance, itemCurrency)}</dd></div>
                  <div><dt>Créée par</dt><dd>{item.reservation.createdByName ?? '—'}</dd></div>
                  {item.invoice && <><div><dt>Facture</dt><dd>{item.invoice.number} · émise le {formatDateTime(item.invoice.issuedAt, timezone)}</dd></div><div><dt>Payeur</dt><dd>{item.invoice.payerName ?? item.reservation.client.name}</dd></div></>}
                  {item.paidAt && <div><dt>Dernier règlement</dt><dd>{formatDateTime(item.paidAt, timezone)}</dd></div>}
                </dl></div>}
              </li>;
            })}
          </ul>}
          {isOpen && group.items.length > limit && <button type="button" className="reception-link-button reception-resa-more" onClick={() => setLimits((current) => ({ ...current, [group.id]: limit + RESERVATION_PAGE }))}>Afficher plus ({group.items.length - limit} restant(s))</button>}
        </section>;
      })}
    </div>}
  </>;
}

function StaysSection({ modify, editClient, overview, stays, permissions, currency, timezone, checkOut, extend, occupants, move, openFolio, refresh, navigate }: {
  modify: (item: Reservation) => void;
  editClient: (item: Reservation) => void;
  overview: Overview | null;
  stays: Reservation[];
  permissions: string[];
  currency: string;
  timezone: string;
  checkOut: (item: Reservation) => void;
  extend: (item: Reservation) => void;
  occupants: (item: Reservation) => void;
  move: (item: Reservation) => void;
  openFolio: (item: Reservation) => void;
  refresh: () => void;
  navigate: (section: Section) => void;
}) {
  const can = (permission: string) => permissions.includes(permission);
  return <>
    <div className="reception-heading-actions"><button className="reception-button" onClick={refresh}>Actualiser la réception</button></div>
    <div className="reception-overview-grid">
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Arrivées prévues aujourd’hui</p><h2>{overview?.arrivals ?? 0} arrivée(s)</h2></div><DoorOpen size={18} /></div>
        {overview?.todayArrivals.length ? <div className="reception-queue-columns"><div>{overview.todayArrivals.map((item) => <div className="reception-queue-row" key={item.id}><span><strong>{item.client.name}</strong><small>{item.reference} · {item.room ? `ch. ${item.room.number}` : 'chambre à attribuer'}</small></span><span><StatusBadge value={item.status} />{item.status === 'CONFIRMED' && can('stays.checkin') && <button className="reception-button primary" onClick={() => navigate('reservations')}>Check-in</button>}</span></div>)}</div></div> : <p className="reception-note">Aucune arrivée planifiée aujourd’hui. Pour un walk-in, créez la réservation du jour puis confirmez le check-in.</p>}
      </article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Départs prévus aujourd’hui</p><h2>{overview?.departures ?? 0} départ(s)</h2></div><LogOut size={18} /></div>
        {overview?.todayDepartures.length ? <div className="reception-queue-row-list">{overview.todayDepartures.map((item) => <div className="reception-queue-row" key={item.id}><span><strong>{item.client.name}</strong><small>{item.reference} · {item.room ? `ch. ${item.room.number}` : 'chambre à attribuer'} · {item.stayType === 'SIESTA' ? 'Sieste' : 'Nuitée'}{item.expectedCheckOutAt ? ` · fin prévue ${formatDateTime(item.expectedCheckOutAt, timezone)}` : ''}</small></span><StatusBadge value="CHECKED_IN" /></div>)}</div> : <p className="reception-note">Aucun départ prévu aujourd’hui.</p>}
      </article>
    </div>
    <div className="reception-panel reception-table-panel">
      <div className="reception-panel-heading"><div><p>Clients actuellement hébergés</p><h2>Séjours en cours · {stays.length}</h2></div><Users size={18} /></div>
      {stays.length ? <CardTable><table className="reception-table"><thead><tr><th>Client / réservation</th><th>Chambre</th><th>Arrivée réelle</th><th>Fin prévue</th><th>Solde</th><th>Actions</th></tr></thead><tbody>{stays.map((item) => <tr key={item.id}><td><strong>{item.client.name}</strong><small>{item.reference} · {item.stayType === 'SIESTA' ? 'Sieste' : 'Nuitée'}</small><small>Séjour créé par {item.createdByName ?? '—'}</small></td><td>{item.room ? <>Ch. {item.room.number}<small>{item.room.category}</small></> : 'À attribuer'}</td><td>{item.stay?.checkedInAt ? formatDateTime(item.stay.checkedInAt, timezone) : '—'}</td><td>{item.stay?.expectedCheckOutAt ? formatDateTime(item.stay.expectedCheckOutAt, timezone) : formatDate(item.checkOutDate)}</td><td><strong>{formatMoney(item.folio?.balance ?? '0', currency)}</strong></td><td><div className="reception-row-actions">{can('reservations.update') && <button className="reception-button" onClick={() => modify(item)}>Modifier</button>}{can('clients.update') && <button className="reception-button" onClick={() => editClient(item)}>Fiche client</button>}{can('folios.view') && <button className="reception-button" onClick={() => openFolio(item)}>Folio</button>}{can('reservations.update') && <button className="reception-button" onClick={() => move(item)}>Changer ch.</button>}{can('stays.extend') && <button className="reception-button" onClick={() => occupants(item)}>Occupants</button>}{item.stayType === 'OVERNIGHT' && can('stays.extend') && <button className="reception-button" onClick={() => extend(item)}>Prolonger</button>}{can('stays.checkout') && <button className="reception-button primary" onClick={() => checkOut(item)}>Check-out</button>}</div></td></tr>)}</tbody></table></CardTable> : <EmptyState text="Aucun client hébergé actuellement." />}
    </div>
  </>;
}

function activityLabel(action: string) {
  const labels: Record<string, string> = {
    RECEPTION_CLIENT_CREATE: 'Client enregistré',
    RECEPTION_CLIENT_UPDATE: 'Fiche client modifiée',
    RECEPTION_CLIENT_ID_DOCUMENT_SET: 'Scan de pièce d’identité enregistré',
    RECEPTION_RESERVATION_CREATE: 'Réservation créée',
    RECEPTION_RESERVATION_UPDATE: 'Réservation modifiée',
    RECEPTION_RESERVATION_CONFIRM: 'Réservation confirmée',
    RECEPTION_RESERVATION_CANCEL: 'Réservation annulée',
    RECEPTION_STAY_CHECK_IN: 'Check-in effectué',
    RECEPTION_STAY_CHECK_IN_CORRECTED: 'Heure d’arrivée corrigée',
    RECEPTION_STAY_CHECK_OUT: 'Check-out effectué',
    RECEPTION_STAY_EXTEND: 'Séjour prolongé',
    RECEPTION_STAY_OCCUPANTS_UPDATE: 'Occupants modifiés',
    RECEPTION_ROOM_MOVE: 'Changement de chambre',
    RECEPTION_ROOM_MAKE_AVAILABLE: 'Chambre rendue disponible',
    RECEPTION_PAYMENT_COLLECT: 'Paiement enregistré',
    RECEPTION_CASH_SESSION_OPEN: 'Caisse ouverte',
    RECEPTION_CASH_SESSION_CLOSE: 'Caisse clôturée',
    RECEPTION_FOLIO_LINE_ADD: 'Prestation ajoutée',
    RECEPTION_INVOICE_ISSUE: 'Facture émise',
  };
  return labels[action] ?? action;
}

function activityDetail(event: ActivityEvent, currency: string) {
  if (event.action !== 'RECEPTION_PAYMENT_COLLECT' || typeof event.details !== 'object' || event.details === null || Array.isArray(event.details)) return null;
  const details = event.details as Record<string, unknown>;
  if (typeof details.amount !== 'string' || typeof details.method !== 'string') return null;
  return `${formatMoney(details.amount, currency)} · ${details.method}`;
}

function ActivitySection({ data, filters, setFilters, currency, timezone }: {
  data: ActivityEvent[];
  filters: { scope: string; period: string };
  setFilters: (next: { scope: string; period: string }) => void;
  currency: string;
  timezone: string;
}) {
  const grouping = filters.period === 'day' ? 'day' : filters.period === 'week' ? 'week' : filters.period === 'month' ? 'month' : 'year';
  const buckets = new Map<string, ActivityEvent[]>();
  for (const event of data) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(event.createdAt));
    const year = parts.find((part) => part.type === 'year')?.value ?? '0000';
    const month = parts.find((part) => part.type === 'month')?.value ?? '01';
    const day = parts.find((part) => part.type === 'day')?.value ?? '01';
    let key = `${year}-${month}-${day}`;
    if (grouping === 'week') {
      const monday = new Date(`${key}T12:00:00.000Z`);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
      key = monday.toISOString().slice(0, 10);
    } else if (grouping === 'month') key = `${year}-${month}`;
    else if (grouping === 'year') key = year;
    buckets.set(key, [...(buckets.get(key) ?? []), event]);
  }
  const bucketLabel = (key: string) => {
    if (grouping === 'year') return key;
    const date = new Date(`${key.length === 7 ? `${key}-01` : key}T12:00:00.000Z`);
    return grouping === 'week'
      ? `Semaine du ${new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: timezone }).format(date)}`
      : grouping === 'month'
        ? new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: timezone }).format(date)
        : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: timezone }).format(date);
  };
  return <div className="reception-panel reception-table-panel reception-activity-page">
    <div className="reception-panel-heading"><div><p>Traçabilité</p><h2>Historique des opérations</h2></div><History size={18} /></div>
    <div className="reception-period-filter">
      <span>Portée :</span>
      <button type="button" className={`reception-chip${filters.scope === 'mine' ? ' is-active' : ''}`} onClick={() => setFilters({ ...filters, scope: 'mine' })}>Mes opérations</button>
      <button type="button" className={`reception-chip${filters.scope === 'all' ? ' is-active' : ''}`} onClick={() => setFilters({ ...filters, scope: 'all' })}>Toute l’équipe</button>
      <span>Période :</span>
      {(['day', 'week', 'month', 'year', '99years'] as const).map((value) => <button key={value} type="button" className={`reception-chip${filters.period === value ? ' is-active' : ''}`} onClick={() => setFilters({ ...filters, period: value })}>{{ day: 'Jour', week: 'Semaine', month: 'Mois', year: 'Année', '99years': '99 ans' }[value]}</button>)}
    </div>
    {data.length ? <CardTable><table className="reception-table"><thead><tr><th>Date & heure</th><th>Auteur</th><th>Opération</th><th>Cible</th><th>Résultat</th></tr></thead><tbody>{[...buckets.entries()].map(([key, events]) => <Fragment key={key}><tr className="reception-activity-group"><th colSpan={5}>{bucketLabel(key)} <small>· {events.length} opération(s)</small></th></tr>{events.map((event) => <tr key={event.id}><td>{formatDateTime(event.createdAt, timezone)}</td><td>{event.mine ? <strong>{event.actor} (moi)</strong> : event.actor}</td><td>{activityLabel(event.action)}{activityDetail(event, currency) && <small>{activityDetail(event, currency)}</small>}</td><td><small>{event.targetId ?? '—'}</small></td><td><span className={`reception-status status-${event.result.toLowerCase()}`}>{event.result === 'SUCCESS' ? 'Succès' : 'Échec'}</span></td></tr>)}</Fragment>)}</tbody></table></CardTable> : <EmptyState text="Aucune opération sur cette période." />}
    <p className="reception-note">Les opérations des collègues sont consultables en lecture seule.</p>
  </div>;
}

function NotificationsSection({ data, timezone, markRead }: {
  data: NotificationItem[];
  timezone: string;
  markRead: () => void;
}) {
  return <div className="reception-panel reception-table-panel">
    <div className="reception-panel-heading"><div><p>Équipe & système</p><h2>Notifications</h2></div><div><button className="reception-button" onClick={markRead} disabled={!data.some((item) => !item.readAt)}>Tout marquer comme lu</button></div></div>
    {data.length ? <ul className="reception-notification-list">{data.map((item) => <li key={item.id} className={item.readAt ? '' : 'is-unread'}><span>{item.message}</span><time>{formatDateTime(item.createdAt, timezone)}</time></li>)}</ul> : <EmptyState text="Aucune notification." />}
  </div>;
}

function ProfileSection({ name, account, permissions, currency, session, passwordForm, setPasswordForm, changePassword, logout }: {
  name: string;
  account: { id: string; email: string; role: string; activeFrom: string | null; createdAt: string };
  permissions: string[];
  currency: string;
  session: CashSession | null;
  passwordForm: { currentPassword: string; newPassword: string };
  setPasswordForm: (value: { currentPassword: string; newPassword: string }) => void;
  changePassword: (event: FormEvent<HTMLFormElement>) => void;
  logout: () => void;
}) {
  return <>
    <div className="reception-overview-grid reception-profile-grid">
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Compte individuel</p><h2>{name}</h2></div><UserRound size={18} /></div>
        <dl className="reception-client-facts">
          <div><dt>E-mail</dt><dd>{account.email}</dd></div>
          <div><dt>Rôle</dt><dd>{account.role}</dd></div>
          <div><dt>Dernière connexion</dt><dd>{account.activeFrom ? formatDateTime(account.activeFrom, 'UTC') : '—'}</dd></div>
          <div><dt>Session de caisse</dt><dd>{session ? `Ouverte · ${formatMoney(session.expectedCash, currency)} attendus` : 'Fermée'}</dd></div>
        </dl>
        <p className="reception-note">Chaque réceptionniste dispose d’un identifiant individuel ; aucun compte partagé.</p>
        <button className="reception-button" onClick={logout}><LogOut size={15} />Se déconnecter</button>
      </article>
      <article className="reception-panel"><div className="reception-panel-heading"><div><p>Sécurité</p><h2>Changer mon mot de passe</h2></div><ShieldAlert size={18} /></div>
        <form className="reception-operation-form" onSubmit={changePassword}>
          <label><span>Mot de passe actuel</span><input type="password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} minLength={8} maxLength={128} required autoComplete="current-password" /></label>
          <label><span>Nouveau mot de passe (12 caractères min.)</span><input type="password" value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} minLength={12} maxLength={128} required autoComplete="new-password" /></label>
          <button className="reception-button primary">Modifier le mot de passe</button>
          <p className="reception-note">Toutes les sessions seront déconnectées après le changement.</p>
        </form>
      </article>
      <article className="reception-panel reception-profile-permissions"><div className="reception-panel-heading"><div><p>Droits attribués</p><h2>Mes permissions</h2></div><ShieldAlert size={18} /></div>
        <div className="reception-permission-list">{permissions.slice().sort().map((permission) => <span key={permission} className="reception-chip">{permissionLabel(permission)}</span>)}</div>
      </article>
    </div>
  </>;
}

function ClientEditDialog({ form, setForm, client, idScan, setIdScan, close, submit }: {
  form: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string };
  setForm: (value: { name: string; phone: string; email: string; nationality: string; address: string; idType: string; idNumber: string; notes: string }) => void;
  client: Client;
  idScan: File | null;
  setIdScan: (file: File | null) => void;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const idTypes = ['', 'Carte nationale d’identité', 'Passeport', 'Carte de séjour', 'Autre'];
  return <div className="reception-modal-backdrop" role="presentation"><form className="reception-modal reception-edit-modal" role="dialog" aria-modal="true" aria-labelledby="reception-client-edit-title" onSubmit={submit}>
    <div className="reception-modal-head"><div><p>Fiche client · créée par {client.createdByName ?? client.creator?.name ?? '—'}</p><h2 id="reception-client-edit-title">Modifier {client.name}</h2></div><button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    <label><span>Nom complet</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} minLength={2} maxLength={160} required /></label>
    <label><span>Téléphone</span><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} maxLength={40} /></label>
    <label><span>E-mail</span><input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={191} /></label>
    <label><span>Nationalité</span><input value={form.nationality} onChange={(event) => setForm({ ...form, nationality: event.target.value })} maxLength={80} /></label>
    <label><span>Adresse</span><input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} maxLength={255} /></label>
    <label><span>Type de pièce d’identité</span><select value={form.idType} onChange={(event) => setForm({ ...form, idType: event.target.value })}>{idTypes.map((type) => <option value={type} key={type || 'none'}>{type || 'Non renseignée'}</option>)}</select></label>
    <label><span>Numéro de pièce</span><input value={form.idNumber} onChange={(event) => setForm({ ...form, idNumber: event.target.value })} maxLength={80} /></label>
    <label><span>Scan de la pièce d’identité</span><IdScanCapture file={idScan} onChange={setIdScan} existingName={client.idDocumentName} emptyHint="Aucun scan enregistré · JPEG, PNG, WebP ou PDF · 5 Mo max. Un nouveau scan remplacera l’ancien." /></label>
    {client.idDocumentName && <p className="reception-note"><a className="reception-scan-link" href={`/api/reception/clients/${client.id}/document`} target="_blank" rel="noreferrer">Ouvrir le scan actuel</a></p>}
    <label><span>Informations complémentaires</span><textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} maxLength={500} rows={2} /></label>
    <p className="reception-note">Le créateur d’origine reste {client.createdByName ?? client.creator?.name ?? 'inconnu'} : cette mention n’est jamais écrasée.</p>
    <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={close}>Annuler</button><button className="reception-button primary">Enregistrer</button></div>
  </form></div>;
}

function ReservationCommissionDialog({ reservation, currency, close, submit }: {
  reservation: Reservation;
  currency: string;
  close: () => void;
  submit: (input: { recipientName: string; recipientPhone: string }) => Promise<boolean>;
}) {
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  return <div className="reception-modal-backdrop" role="presentation"><form className="reception-modal reception-edit-modal" role="dialog" aria-modal="true" aria-labelledby="reception-commission-title" onSubmit={(event) => {
    event.preventDefault();
    void submit({ recipientName, recipientPhone }).then((saved) => { if (saved) close(); });
  }}>
    <div className="reception-modal-head"><div><p>{reservation.reference} · {reservation.client.name}</p><h2 id="reception-commission-title">Verser la commission apporteur</h2></div><button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    <p className="reception-note">La commission de {formatInputMoney(Number(REFERRAL_COMMISSION_XAF), currency)} sera déduite de votre caisse ouverte. La facture et les règlements du client ne changent pas.</p>
    <label><span>Nom de la personne qui a apporté le client</span><input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} required minLength={2} maxLength={70} /></label>
    <label><span>Téléphone de cette personne</span><input type="tel" value={recipientPhone} onChange={(event) => setRecipientPhone(event.target.value)} required minLength={6} maxLength={25} /></label>
    <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={close}>Annuler</button><button className="reception-button primary">Verser la commission</button></div>
  </form></div>;
}

function MoveRoomDialog({ reservation, rooms, value, setValue, close, submit }: {
  reservation: Reservation;
  rooms: Room[];
  value: string;
  setValue: (id: string) => void;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <div className="reception-modal-backdrop" role="presentation"><form className="reception-modal reception-edit-modal" role="dialog" aria-modal="true" aria-labelledby="reception-move-title" onSubmit={submit}>
    <div className="reception-modal-head"><div><p>{reservation.reference} · chambre actuelle {reservation.room?.number ?? '—'}</p><h2 id="reception-move-title"><ArrowLeftRight size={16} /> Changer de chambre</h2></div><button type="button" className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    <label><span>Chambre disponible pour la fin du séjour</span><select value={value} onChange={(event) => setValue(event.target.value)} required><option value="">Choisir une chambre</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.number} · {room.category}</option>)}</select>{!rooms.length && <small>Aucune chambre disponible. Choisissez une autre période.</small>}</label>
    <p className="reception-note">L’ancienne chambre sera automatiquement libérée. L’opération est journalisée à votre nom.</p>
    <div className="reception-modal-actions"><button type="button" className="reception-button" onClick={close}>Annuler</button><button className="reception-button primary" disabled={!value}>Confirmer le transfert</button></div>
  </form></div>;
}

function HistoryDialog({ data, timezone, close }: { data: { reservation: Reservation; events: ActivityEvent[] }; timezone: string; close: () => void }) {
  return <div className="reception-modal-backdrop" role="presentation"><section className="reception-modal" role="dialog" aria-modal="true" aria-labelledby="reception-history-title"><div className="reception-modal-head"><div><p>{data.reservation.reference} · {data.reservation.client.name}</p><h2 id="reception-history-title">Historique des modifications</h2></div><button className="reception-icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    {data.events.length ? <ul className="reception-activity-list">{data.events.map((event) => <li key={event.id}><span><strong>{event.actor}{event.mine ? ' (moi)' : ''}</strong><small>{activityLabel(event.action)} · {formatDateTime(event.createdAt, timezone)}</small></span></li>)}</ul> : <EmptyState text="Aucune opération enregistrée." />}
    <div className="reception-modal-actions"><button className="reception-button" onClick={close}>Fermer</button></div></section></div>;
}

function EmptyState({ text }: { text: string }) {
  return <div className="reception-empty"><span><Search size={18} /></span><p>{text}</p></div>;
}
