import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authorizedScope } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';
import { invoicedFolioTotals } from '@/server/reception';
import { hotelConfiguration } from '@/server/hotel';
import { periodStartInTimeZone } from '@/features/reception/domain';

export const instant = false;

const folioInclude = {
  lines: { select: { amount: true } },
  payments: { select: { amount: true, createdAt: true } },
  invoice: { select: { id: true, number: true, payerName: true, currency: true, totalAmount: true, issuedAt: true } },
  reservation: {
    select: {
      id: true,
      reference: true,
      status: true,
      createdBy: true,
      createdByName: true,
      checkInDate: true,
      checkOutDate: true,
      stayType: true,
      creator: { select: { name: true } },
      client: { select: { id: true, name: true, phone: true } },
      room: { select: { number: true } },
    },
  },
} satisfies Prisma.FolioInclude;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    await authorizedScope('folios.view');
    const status = url.searchParams.get('status') ?? 'all';
    const query = url.searchParams.get('q')?.trim() ?? '';
    const periodParam = url.searchParams.get('period') ?? 'all';
    const period = periodParam === 'day' || periodParam === 'week' || periodParam === 'month' || periodParam === 'year' ? periodParam : null;
    const configuration = period ? await hotelConfiguration() : null;
    const rangeStart = configuration && period
      ? periodStartInTimeZone(period, new Date(), configuration.timezone)
      : null;

    const folios = await db.folio.findMany({
      where: {
        ...(query ? {
          OR: [
            { reservation: { reference: { contains: query } } },
            { reservation: { client: { name: { contains: query } } } },
            { reservation: { room: { number: { contains: query } } } },
            { invoice: { number: { contains: query } } },
          ],
        } : {}),
        ...(status === 'invoiced' ? { invoice: { isNot: {} } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: rangeStart ? 2000 : 200,
      include: folioInclude,
    });

    const items = folios
      .filter((folio) => folio.reservation && folio.reservation.status !== 'CANCELLED')
      .map((folio) => {
        const totals = invoicedFolioTotals(folio, folio.invoice);
        const paymentStatus = totals.balance.gt(0)
          ? (totals.paid.gt(0) ? 'partial' : 'unpaid')
          : 'paid';
        const paidAt = folio.payments.reduce<Date | null>(
          (latest, payment) => (!latest || payment.createdAt > latest ? payment.createdAt : latest),
          null,
        );
        const activityAt = paidAt ?? folio.invoice?.issuedAt ?? folio.createdAt;
        return {
          paidAt: paidAt?.toISOString() ?? null,
          activityAt: activityAt.toISOString(),
          id: folio.id,
          status: folio.status,
          paymentStatus,
          billed: totals.billed.toFixed(2),
          paid: totals.paid.toFixed(2),
          balance: totals.balance.toFixed(2),
          invoice: folio.invoice,
          reservation: {
            id: folio.reservation.id,
            reference: folio.reservation.reference,
            status: folio.reservation.status,
            createdByName: folio.reservation.createdByName ?? folio.reservation.creator?.name ?? null,
            checkInDate: folio.reservation.checkInDate.toISOString().slice(0, 10),
            checkOutDate: folio.reservation.checkOutDate.toISOString().slice(0, 10),
            stayType: folio.reservation.stayType,
            client: folio.reservation.client,
            room: folio.reservation.room?.number ?? null,
          },
        };
      })
      .filter((item) => (!rangeStart || new Date(item.activityAt) >= rangeStart)
        && (status === 'all' || status === 'invoiced' || item.paymentStatus === status));

    return NextResponse.json({ folios: items });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
