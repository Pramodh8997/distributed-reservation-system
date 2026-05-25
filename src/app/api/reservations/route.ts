import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import redis from "@/lib/redis";
import { getCachedResponse, setCachedResponse } from "@/lib/idempotency";
import { z } from "zod";

const reservationSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  quantity: z.number().int().positive(),
  expiresInMinutes: z.number().int().positive().default(10),
});

// Helper: Acquire lock with simple retry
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

export async function POST(req: NextRequest) {
  const idempotencyKey = req.headers.get("idempotency-key");

  try {
    // 1. If Idempotency-Key exists, check Redis cache
    if (idempotencyKey) {
      const cached = await getCachedResponse(idempotencyKey);
      if (cached) {
        return NextResponse.json(cached.body, { status: cached.status });
      }
    }

    const body = await req.json();
    const result = reservationSchema.safeParse(body);
    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid inputs", details: result.error.format() },
        { status: 400 }
      );
    }

    const { productId, warehouseId, quantity, expiresInMinutes } = result.data;

    // 2. Define lock key for the inventory item
    const lockKey = `locks:inventory:${productId}:${warehouseId}`;

    // 3. Try to acquire the lock
    const lockAcquired = await acquireLock(lockKey);
    if (!lockAcquired) {
      return NextResponse.json(
        { error: "Too many concurrent requests. Please try again." },
        { status: 429 }
      );
    }

    try {
      // 4. Run database isolation inside a Transaction
      const reservation = await prisma.$transaction(async (tx) => {
        // Fetch current physical stock levels
        const inventory = await tx.inventory.findUnique({
          where: {
            product_warehouse_unique: {
              productId,
              warehouseId,
            },
          },
        });

        if (!inventory) {
          throw new Error("INSUFFICIENT_STOCK");
        }

        // Fetch sum of all active PENDING reservations
        const activeReservations = await tx.reservation.findMany({
          where: {
            productId,
            warehouseId,
            status: "PENDING",
            expiresAt: {
              gt: new Date(),
            },
          },
        });

        const reservedQty = activeReservations.reduce((sum, res) => sum + res.quantity, 0);
        const availableQty = inventory.quantity - reservedQty;

        if (availableQty < quantity) {
          throw new Error("INSUFFICIENT_STOCK");
        }

        // Generate reservation record
        const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);
        return await tx.reservation.create({
          data: {
            productId,
            warehouseId,
            quantity,
            status: "PENDING",
            expiresAt,
          },
          include: {
            product: true,
            warehouse: true,
          },
        });
      });

      const responsePayload = {
        message: "Inventory successfully reserved.",
        reservation: {
          id: reservation.id,
          productId: reservation.productId,
          productName: reservation.product.name,
          warehouseId: reservation.warehouseId,
          warehouseName: reservation.warehouse.name,
          quantity: reservation.quantity,
          status: reservation.status,
          expiresAt: reservation.expiresAt.toISOString(),
        },
      };

      // 5. Cache response for Idempotency if key is present
      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 201, body: responsePayload });
      }

      return NextResponse.json(responsePayload, { status: 201 });
    } finally {
      // 6. Release lock in all success/failure flows
      await releaseLock(lockKey);
    }
  } catch (error: any) {
    if (error.message === "INSUFFICIENT_STOCK") {
      const responsePayload = { error: "Insufficient available inventory to fulfill reservation." };
      if (idempotencyKey) {
        await setCachedResponse(idempotencyKey, { status: 409, body: responsePayload });
      }
      return NextResponse.json(responsePayload, { status: 409 });
    }

    console.error("POST /api/reservations error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during reservation." },
      { status: 500 }
    );
  }
}
