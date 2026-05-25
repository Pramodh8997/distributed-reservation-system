# Allo — Multi-Warehouse Inventory Reservation System

A production-grade, race-condition-safe inventory reservation engine for multi-warehouse retail and D2C brands. Built for Allo's take-home engineering challenge.

**Live URL:** [https://allo-reservation-system-one.vercel.app](https://allo-reservation-system-one.vercel.app)
**Stack:** Next.js 15 · TypeScript · Tailwind CSS · Prisma 6 · PostgreSQL · Redis (ioredis) · Zod · TanStack Query

---

## The Problem

When a customer proceeds to checkout, payment can take several minutes (3DS, UPI, wallet redirects). During that window, thousands of concurrent shoppers may view the same product page.

| Naive approach | Problem |
|---|---|
| Decrement stock at payment time | Two customers can pay for the same unit → refunds, ops mess |
| Decrement at add-to-cart | Inventory looks depleted; 80% of carts abandoned → conversion tanks |

**The solution:** a timed reservation — hold units for 10 minutes at checkout start. On payment success, confirm and permanently decrement. On failure or timeout, release the hold.

---

## How to Run Locally

### Prerequisites
- Node.js 18+
- PostgreSQL database (Neon, Supabase, Railway — **hosted, not local**)
- Redis instance (Upstash or local)

### 1. Clone & Install

```bash
git clone <your-repo-url>
cd allo-reservation-system
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your real credentials:

```env
# Hosted PostgreSQL (Neon, Supabase, Railway)
DATABASE_URL="postgresql://user:password@host:5432/allo_reservations?schema=public"

# Redis (Upstash or local)
REDIS_URL="redis://localhost:6379"
# For Upstash TLS: rediss://:<password>@<host>:6379
```

### 3. Run Migrations

```bash
# Apply the schema + CHECK constraints to your hosted PostgreSQL
npx prisma migrate deploy

# Or during development (creates migration if schema changed)
npx prisma migrate dev
```

### 4. Seed the Database

```bash
npx prisma db seed
```

This populates:
- **5 Products** — iPhone 15 Pro Max, MacBook Pro, Sony WH-1000XM5, iPad Air, Nintendo Switch OLED
- **3 Warehouses** — Silicon Valley, Texas, Euro-Central
- **Distributed inventory** — including **1 unit** of the Nintendo Switch in Silicon Valley (perfect for testing race conditions)
- **Sample reservations** — pending, completed, and cancelled states

### 5. Start the Dev Server

```bash
npm run dev
```

Navigate to [http://localhost:3000](http://localhost:3000).

---

## API Reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/products` | List products with available stock per warehouse |
| `GET` | `/api/warehouses` | List all warehouses |
| `POST` | `/api/reservations` | Create a reservation (returns `409` if insufficient stock) |
| `GET` | `/api/reservations/:id` | Get reservation details |
| `POST` | `/api/reservations/:id/confirm` | Confirm reservation / deduct stock (returns `410` if expired) |
| `POST` | `/api/reservations/:id/release` | Release reservation early |
| `POST` | `/api/reservations/cleanup` | Batch-expire past-due PENDING reservations (for cron) |

### Request Body — `POST /api/reservations`

```json
{
  "productId": "uuid",
  "warehouseId": "uuid",
  "quantity": 1,
  "expiresInMinutes": 10
}
```

### Idempotency (Bonus)

All mutating endpoints support an `Idempotency-Key` header. If a client retries with the same key within 24 hours, the original response is returned from Redis without repeating any side effects.

```bash
curl -X POST /api/reservations \
  -H "Idempotency-Key: my-unique-key-123" \
  -H "Content-Type: application/json" \
  -d '{"productId": "...", "warehouseId": "...", "quantity": 1}'
```

---

## Concurrency & Race Condition Safety

This is the core of the exercise. Two simultaneous requests for the last unit of a SKU must result in exactly one success and one `409`.

### Strategy: Redis Distributed Lock + DB Transaction

```
Request A ──► acquire lock(product:warehouse) ──► check stock ──► create reservation ──► release lock
Request B ──► acquire lock(product:warehouse) ──► WAIT (retry loop, 100ms intervals) ──► acquire ──► check stock ──► 409 (0 available)
```

**Step-by-step:**

1. **Redis NX lock** (`SET key token NX PX 5000`) — only one request proceeds at a time per `productId:warehouseId` pair. Others retry up to 15 times with 100ms backoff.
2. **Prisma `$transaction`** — inside the lock, we re-read current inventory, sum all active PENDING holds, compute `available = total − reserved`, and reject if insufficient.
3. **Lock released** in a `finally` block so failures never leave stale locks.

This two-layer approach covers:
- **Single-server race**: The DB transaction ensures atomicity even if Redis lock is skipped.
- **Multi-server race**: The Redis lock serialises requests across all replicas.
- **Lock crashes**: TTL of 5s auto-expires stale locks.

Why not a `SELECT FOR UPDATE` pessimistic DB lock alone? That requires a long-lived DB transaction and can cause connection exhaustion under high concurrency. Redis is far cheaper for lock coordination.

---

## Reservation Expiry Mechanism

### In Production (Vercel Cron)

Add to `vercel.json`:

```json
{
  "crons": [
    {
      "path": "/api/reservations/cleanup",
      "schedule": "* * * * *"
    }
  ]
}
```

This calls `POST /api/reservations/cleanup` every minute, which batch-updates all `PENDING` reservations past their `expiresAt` to `EXPIRED`.

### Lazy Read-time Cleanup

Every `POST /api/reservations/:id/confirm` call also checks `expiresAt` against `new Date()` at read time and marks the reservation `EXPIRED` immediately if needed. This means:

- **Stock is logically released the instant `expiresAt` passes** — the `available = total − active_PENDING_holds` calculation in `GET /api/products` always filters by `expiresAt > now`, so expired reservations are never counted as active holds.
- The cron job is a hygiene pass to update statuses for reporting/dashboards, not a correctness requirement.

---

## Database Schema

```
products          warehouses
   │                  │
   └──── inventories ─┘   ← composite unique (productId, warehouseId)
   │                  │      CHECK quantity >= 0
   └── reservations ──┘   ← CHECK quantity > 0
                              INDEX on (status), (expiresAt)
```

### CHECK Constraints (Database Level)

```sql
ALTER TABLE "inventories" ADD CONSTRAINT "quantity_non_negative" CHECK ("quantity" >= 0);
ALTER TABLE "reservations" ADD CONSTRAINT "quantity_positive"    CHECK ("quantity" > 0);
```

These constraints live in `prisma/migrations/20260523000000_init_schema/migration.sql` and are applied by `npx prisma migrate deploy`.

---

## Project Structure

```
src/
├── app/
│   ├── api/
│   │   ├── products/route.ts               # GET /api/products
│   │   ├── warehouses/route.ts             # GET /api/warehouses
│   │   └── reservations/
│   │       ├── route.ts                    # POST /api/reservations (lock + tx)
│   │       ├── cleanup/route.ts            # Cron batch expiry
│   │       └── [id]/
│   │           ├── route.ts                # GET reservation
│   │           ├── confirm/route.ts        # POST confirm (lock + deduct)
│   │           └── release/route.ts        # POST release/cancel
│   ├── reservation/[id]/page.tsx           # Checkout page + countdown
│   ├── page.tsx                            # Product catalog
│   ├── layout.tsx                          # Root layout
│   └── providers.tsx                       # React Query provider
├── lib/
│   ├── prisma.ts                           # Singleton PrismaClient
│   ├── redis.ts                            # Singleton Redis client
│   ├── idempotency.ts                      # Redis idempotency helpers
│   └── utils.ts                            # Tailwind cn() utility
prisma/
├── schema.prisma                           # DB schema
├── seed.ts                                 # Realistic sample data
└── migrations/
    └── 20260523000000_init_schema/
        └── migration.sql                   # Full schema + CHECK constraints
```

---

## Deployment Guide (Vercel + Neon + Upstash)

1. **Neon** (PostgreSQL): Create project → copy connection string → set `DATABASE_URL`
2. **Upstash** (Redis): Create database → copy Redis URL → set `REDIS_URL`
3. **Vercel**: Import repo → add env vars → deploy
4. **Post-deploy**: Run `npx prisma migrate deploy` and `npx prisma db seed` from your local machine pointing at the production `DATABASE_URL`.

---

## Trade-offs & What I'd Do Differently

| Area | Current approach | With more time |
|---|---|---|
| **Locking** | Redis NX lock + DB transaction | Evaluate Redlock (multi-node Redis) for HA Redis clusters |
| **Expiry cleanup** | Vercel Cron every 1 min | Dedicated background worker with sub-minute precision |
| **Stock calculation** | Runtime SUM of PENDING holds | Materialised `reservedQuantity` column with trigger updates |
| **Auth** | None | NextAuth.js with user-scoped reservations |
| **Observability** | Console logs | Structured logging (Pino) + Datadog/Sentry |
| **Tests** | None | Jest unit tests for lock logic + Playwright E2E for checkout flow |
| **Prisma seed** | Runs in every environment | Separate `seed:prod` and `seed:dev` scripts |
