import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id },
    });

    if (!reservation) {
      return NextResponse.json({ error: "Reservation not found" }, { status: 404 });
    }

    // 1. If already cancelled or expired, success (idempotent cancellation)
    if (reservation.status === "CANCELLED" || reservation.status === "EXPIRED") {
      return NextResponse.json({
        message: "Reservation already released.",
        reservation,
      });
    }

    // 2. If already completed/confirmed, cannot release anymore
    if (reservation.status === "CONFIRMED" || reservation.status === "COMPLETED") {
      return NextResponse.json(
        { error: "Cannot release a confirmed reservation." },
        { status: 400 }
      );
    }

    // 3. Update reservation status to CANCELLED
    const updatedReservation = await prisma.reservation.update({
      where: { id },
      data: {
        status: "CANCELLED",
      },
    });

    return NextResponse.json({
      message: "Reservation successfully released.",
      reservation: updatedReservation,
    });
  } catch (error) {
    console.error("POST /api/reservations/:id/release error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during release." },
      { status: 500 }
    );
  }
}
