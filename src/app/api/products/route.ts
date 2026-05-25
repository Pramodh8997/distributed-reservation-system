import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 1. Fetch products, their inventories, and active non-expired PENDING reservations
    const products = await prisma.product.findMany({
      include: {
        inventories: {
          include: {
            warehouse: true,
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    // 2. Fetch all active PENDING reservations
    const activeReservations = await prisma.reservation.findMany({
      where: {
        status: "PENDING",
        expiresAt: {
          gt: new Date(),
        },
      },
      select: {
        productId: true,
        warehouseId: true,
        quantity: true,
      },
    });

    // 3. Map products to include reserved and available stock
    const productsWithStock = products.map((product) => {
      const mappedInventories = product.inventories.map((inv) => {
        // Calculate total pending holds for this product and warehouse
        const pendingHolds = activeReservations
          .filter(
            (res) =>
              res.productId === product.id && res.warehouseId === inv.warehouseId
          )
          .reduce((sum, res) => sum + res.quantity, 0);

        const available = Math.max(0, inv.quantity - pendingHolds);

        return {
          warehouse: {
            id: inv.warehouse.id,
            code: inv.warehouse.code,
            name: inv.warehouse.name,
            address: inv.warehouse.address,
          },
          totalQuantity: inv.quantity,
          reservedQuantity: pendingHolds,
          availableQuantity: available,
        };
      });

      return {
        id: product.id,
        sku: product.sku,
        name: product.name,
        description: product.description,
        price: product.price,
        inventories: mappedInventories,
      };
    });

    return NextResponse.json(productsWithStock);
  } catch (error) {
    console.error("GET /api/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch products" },
      { status: 500 }
    );
  }
}
