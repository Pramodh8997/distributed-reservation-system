import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import redis from "@/lib/redis";
import { getCachedResponse, setCachedResponse } from "@/lib/idempotency";

// Helper: Acquire lock
async function acquireLock(key: string, ttlMs = 5000, maxRetries = 15, delayMs = 100): Promise<boolean> {
  const token = Math.random().toString(36).slice(2);
  for (let i = 0; i < maxRetries; i++) {
    const result = await (redis as any).set(key, token, "NX", "PX", ttlMs);
    if (result === "OK") return true;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
}

async function releaseLock(key: string): Promise<void> {
  await redis.del(key);
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const idempotencyKey = req.headers.get("idempotency-key");

  // 1. Check idempotency cache
  if (idempotencyKey) {
    const cached = await getCachedResponse(idempotencyKey);
    if (cached) {
      return NextResponse.json(cached.body, { status: cached.status });
    }
  }

  try {
    // 2. Fetch reservation
    const reservation = await prisma.reservation.findUnique({
      where: { id },
      include: {
        product: true,
        warehouse: true,
      },
    });

    if (!reservation) {
      return NextResponse.json({ error: "Reservation not found" }, { status: 404 });
    }

    // 3. If already confirmed/completed, return success (idempotent state)
    if (reservation.status === "CONFIRMED" || reservation.status === "COMPLETED") {
      const responsePayload = { message: "Reservation already confirmed.", reservation };
      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 200, body: responsePayload });
      }
      return NextResponse.json(responsePayload);
    }

    // 4. Check if reservation is expired or cancelled
    const isExpired = reservation.status === "EXPIRED" || new Date() > reservation.expiresAt;
    const isCancelled = reservation.status === "CANCELLED";

    if (isExpired || isCancelled) {
      // If it has expired in memory but the DB was not updated, lazily flag it
      if (reservation.status === "PENDING") {
        await prisma.reservation.update({
          where: { id },
          data: { status: "EXPIRED" },
        });
      }

      const responsePayload = {
        error: isCancelled ? "Reservation has been cancelled." : "Reservation window has expired.",
      };
      
      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 410, body: responsePayload });
      }
      return NextResponse.json(responsePayload, { status: 410 });
    }

    // 5. Acquire distributed lock on inventory to subtract stock
    const lockKey = `locks:inventory:${reservation.productId}:${reservation.warehouseId}`;
    const lockAcquired = await acquireLock(lockKey);
    if (!lockAcquired) {
      return NextResponse.json(
        { error: "System busy. Please try confirming again in a few seconds." },
        { status: 429 }
      );
    }

    try {
      // 6. Complete the transaction
      const updatedReservation = await prisma.$transaction(async (tx) => {
        const inventory = await tx.inventory.findUnique({
          where: {
            product_warehouse_unique: {
              productId: reservation.productId,
              warehouseId: reservation.warehouseId,
            },
          },
        });

        if (!inventory || inventory.quantity < reservation.quantity) {
          throw new Error("INSUFFICIENT_STOCK");
        }

        // Deduct actual physical inventory stock level permanently
        await tx.inventory.update({
          where: {
            product_warehouse_unique: {
              productId: reservation.productId,
              warehouseId: reservation.warehouseId,
            },
          },
          data: {
            quantity: {
              decrement: reservation.quantity,
            },
          },
        });

        // Update reservation to confirmed/completed status
        return await tx.reservation.update({
          where: { id },
          data: {
            status: "CONFIRMED",
          },
        });
      });

      const responsePayload = {
        message: "Payment success. Reservation confirmed and stock updated.",
        reservation: updatedReservation,
      };

      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 200, body: responsePayload });
      }

      return NextResponse.json(responsePayload);
    } finally {
      // 7. Release lock
      await releaseLock(lockKey);
    }
  } catch (error: any) {
    if (error.message === "INSUFFICIENT_STOCK") {
      const responsePayload = {
        error: "Cannot confirm reservation: Product is out of stock in this warehouse.",
      };
      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 409, body: responsePayload });
      }
      return NextResponse.json(responsePayload, { status: 409 });
    }

    console.error("POST /api/reservations/:id/confirm error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during confirmation." },
      { status: 500 }
    );
  }
}
