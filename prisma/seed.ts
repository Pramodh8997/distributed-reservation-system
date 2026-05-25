import { PrismaClient, ReservationStatus } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("Cleaning up existing database records...");
  await prisma.reservation.deleteMany();
  await prisma.inventory.deleteMany();
  await prisma.warehouse.deleteMany();
  await prisma.product.deleteMany();

  console.log("Seeding strategic Warehouses...");
  const whSV = await prisma.warehouse.create({
    data: {
      code: "WH-US-SV01",
      name: "Silicon Valley Fulfillment Center",
      address: "101 Innovation Way, San Jose, CA 95134",
    },
  });

  const whTX = await prisma.warehouse.create({
    data: {
      code: "WH-US-TX02",
      name: "Texas Logistics Hub",
      address: "500 Logistics Blvd, Austin, TX 78744",
    },
  });

  const whEU = await prisma.warehouse.create({
    data: {
      code: "WH-EU-FR03",
      name: "Euro-Central Depot",
      address: "Industriestrasse 12, 60311 Frankfurt am Main, Germany",
    },
  });

  console.log("Seeding premium Products...");
  const prodIPhone = await prisma.product.create({
    data: {
      sku: "SKU-IPHONE15PM-256",
      name: "iPhone 15 Pro Max (256GB, Titanium)",
      description: "Apple's flagship smartphone with an aerospace-grade titanium design and a 5x Telephoto camera.",
      price: 1199.99,
    },
  });

  const prodMacBook = await prisma.product.create({
    data: {
      sku: "SKU-MBP14M3-512",
      name: 'MacBook Pro 14" (M3, 16GB, 512GB)',
      description: "Next-generation professional laptop featuring Apple's lightning-fast M3 chip.",
      price: 1799.99,
    },
  });

  const prodSony = await prisma.product.create({
    data: {
      sku: "SKU-SONYXM5-BLK",
      name: "Sony WH-1000XM5 Wireless Headphones",
      description: "Industry-leading noise cancelling wireless over-ear headphones with high-res audio support.",
      price: 398.00,
    },
  });

  const prodIPad = await prisma.product.create({
    data: {
      sku: "SKU-IPADAIR-128",
      name: 'iPad Air 10.9" (128GB, Wi-Fi)',
      description: "Lightweight power-house tablet with high-definition Liquid Retina display and M2 chip.",
      price: 599.99,
    },
  });

  const prodSwitch = await prisma.product.create({
    data: {
      sku: "SKU-NNSW-OLED",
      name: "Nintendo Switch OLED Edition",
      description: "Immersive handheld console featuring a vibrant 7-inch OLED screen and enhanced audio.",
      price: 349.99,
    },
  });

  console.log("Seeding localized Inventory stock levels...");
  // SV Center stock
  await prisma.inventory.create({
    data: { productId: prodIPhone.id, warehouseId: whSV.id, quantity: 25 },
  });
  await prisma.inventory.create({
    data: { productId: prodMacBook.id, warehouseId: whSV.id, quantity: 15 },
  });
  // Switch: EXACTLY 1 UNIT left in Silicon Valley to make race conditions extremely easy to test!
  await prisma.inventory.create({
    data: { productId: prodSwitch.id, warehouseId: whSV.id, quantity: 1 },
  });

  // Texas Logistics Hub stock
  await prisma.inventory.create({
    data: { productId: prodIPhone.id, warehouseId: whTX.id, quantity: 50 },
  });
  await prisma.inventory.create({
    data: { productId: prodMacBook.id, warehouseId: whTX.id, quantity: 30 },
  });
  await prisma.inventory.create({
    data: { productId: prodSony.id, warehouseId: whTX.id, quantity: 100 },
  });
  await prisma.inventory.create({
    data: { productId: prodIPad.id, warehouseId: whTX.id, quantity: 45 },
  });
  await prisma.inventory.create({
    data: { productId: prodSwitch.id, warehouseId: whTX.id, quantity: 10 },
  });

  // Euro-Central stock
  await prisma.inventory.create({
    data: { productId: prodSony.id, warehouseId: whEU.id, quantity: 40 },
  });
  await prisma.inventory.create({
    data: { productId: prodIPad.id, warehouseId: whEU.id, quantity: 20 },
  });

  console.log("Seeding active and historic Reservations...");
  
  // 1. Confirmed historic purchase
  await prisma.reservation.create({
    data: {
      productId: prodIPhone.id,
      warehouseId: whTX.id,
      quantity: 1,
      status: ReservationStatus.COMPLETED,
      expiresAt: new Date(Date.now() - 3600 * 1000), // expired an hour ago
    },
  });

  // 2. An active reservation expiring in 5 minutes
  await prisma.reservation.create({
    data: {
      productId: prodSony.id,
      warehouseId: whTX.id,
      quantity: 2,
      status: ReservationStatus.PENDING,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000), // active for 5 more mins
    },
  });

  // 3. A cancelled/released reservation
  await prisma.reservation.create({
    data: {
      productId: prodMacBook.id,
      warehouseId: whSV.id,
      quantity: 1,
      status: ReservationStatus.CANCELLED,
      expiresAt: new Date(Date.now() - 600 * 1000), // expired 10m ago
    },
  });

  console.log("Database seeded successfully!");
}

main()
  .catch((e) => {
    console.error("Error running database seed script:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
