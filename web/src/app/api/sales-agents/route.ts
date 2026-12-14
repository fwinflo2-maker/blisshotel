import { NextResponse } from 'next/server';
import { authorizedScope, roomAssignmentWhere } from '@/server/auth';
import { AppError } from '@/server/policy';
import { db } from '@/server/db';

export const instant = false;

/** Clients amenés par les commerciales : la liste est regroupée à l'écran, par téléphone. */
export async function GET() {
  try {
    const scope = await authorizedScope('reservations.view');
    const reservations = await db.reservation.findMany({
      where: {
        salesAgentName: { not: null },
        ...(scope.roleCode === 'HOTEL_ADMIN' ? { room: { is: roomAssignmentWhere(scope) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: {
        id: true,
        reference: true,
        status: true,
        checkInDate: true,
        checkOutDate: true,
        salesAgentName: true,
        salesAgentPhone: true,
        client: { select: { name: true } },
        room: { select: { number: true } },
      },
    });
    return NextResponse.json({
      reservations: reservations.map((reservation) => ({
        id: reservation.id,
        reference: reservation.reference,
        status: reservation.status,
        checkInDate: reservation.checkInDate.toISOString().slice(0, 10),
        checkOutDate: reservation.checkOutDate.toISOString().slice(0, 10),
        agentName: reservation.salesAgentName!,
        agentPhone: reservation.salesAgentPhone ?? '',
        client: reservation.client.name,
        room: reservation.room?.number ?? null,
      })),
    });
  } catch (error) {
    if (error instanceof AppError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
