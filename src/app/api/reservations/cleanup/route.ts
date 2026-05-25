import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const now = new Date();
    
    // Batch transition all past-due PENDING reservations to EXPIRED
    const result = await prisma.reservation.updateMany({
      where: {
        status: "PENDING",
        expiresAt: {
          lt: now,
        },
      },
      data: {
        status: "EXPIRED",
      },
    });

    return NextResponse.json({
      message: "Expired reservations successfully reaped.",
      reapedCount: result.count,
      timestamp: now.toISOString(),
    });
  } catch (error) {
    console.error("POST /api/reservations/cleanup error:", error);
    return NextResponse.json(
      { error: "Batch cleanup task failed." },
      { status: 500 }
    );
  }
}
export async function GET() {
  // Allow simple diagnostic checks via GET
  return POST();
}
