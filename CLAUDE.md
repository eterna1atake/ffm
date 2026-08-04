# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

# FFM — FEFO Fulfillment Warehouse Management System

ระบบควบคุมคลังวัตถุดิบแบบ FEFO สำหรับโรงงาน (use case หลัก: ไอศกรีม)

```
Purchase Order → Receiving → Quality Control → Released Inventory
  → FEFO Picking → Production Batch → Finished Goods
```

Rebuild จาก reference implementation ที่ `../mini-wms/rm-wms` (fat-lib monolith) ด้วย Clean Architecture + SOLID
Reference ใช้อ่าน **behavior/domain rules/edge cases** เท่านั้น — `lib/*.ts`, `lib/*.test.ts`, `app/api/`
**ไม่ copy:** in-memory state (`lib/store.ts`, `globalThis.__rmWmsPickingState`), fat lib structure

---

## 1. คำสั่งที่ใช้บ่อย

```bash
# Dev
npm run dev                      # Next.js dev server :3000
npm run build

# Quality gate — รันทั้ง 4 หลังแก้โค้ด
npm run lint
npm run typecheck                # next typegen && tsc --noEmit
npm test                         # vitest run (109 tests, no DB)
npm run build

# Test เฉพาะไฟล์ / เฉพาะ case
npx vitest run tests/domain/fefo-allocator.test.ts
npx vitest run -t "shortage"
npm run test:watch

# Database — Prisma Postgres (DATABASE_URL). docker-compose = MySQL เดิม สำหรับ migrate เท่านั้น
npm run db:setup                 # generate + push + seed + verify
npm run db:push                  # ⚠ schema sync แบบ db push — โปรเจกต์นี้ไม่มี migration files
npm run db:seed                  # idempotent — ไม่แตะ inventory balance
npm run db:verify                # ตรวจ invariant ข้อมูล seed

# Migration MySQL เดิม → Postgres (ทำแล้ว, 1535 rows / 25 tables)
docker compose up -d && npm run db:export-mysql   # snapshot JSON จาก LEGACY_MYSQL_URL
npm run db:import-postgres                        # โหลดเข้า DATABASE_URL (--dry-run / --truncate)
npm run db:compare                                # เทียบ row count MySQL ↔ Postgres

# E2E (Playwright) — build ก่อนทุกครั้ง, ใช้ next start :3311
npm run test:e2e
npm run test:e2e:api             # HTTP contract only — ไม่ต้องมี browser
npm run test:e2e:ui              # operator screens — ต้องมี Chromium
E2E_PORT=3312 npm run test:e2e:api
```

Setup ละเอียด (docker, phpMyAdmin :8081, seed users, troubleshooting) → `README.md`

---

## 2. Tech Stack

Next.js 16 App Router · React 19 · Tailwind 4 · Prisma 6 + PostgreSQL (Prisma Postgres) · zod · Vitest · Playwright · `@zxing/browser`

**Next.js 16 มี breaking changes จาก training data** — อ่าน `node_modules/next/dist/docs/` ก่อนเขียนโค้ด

---

## 3. Architecture

```
Presentation     app/**/page.tsx, app/_components/, app/api/**/route.ts
Application      src/application/{context}/{use-cases,ports}/, dto.ts
Domain           src/domain/{context}/{entities,value-objects,services,errors}/
Infrastructure   src/infrastructure/{prisma,auth,http,di,config,system,master-data}/
```

**Dependency rule — ห้ามละเมิด:**
- `domain/` — pure TypeScript. ห้าม import Prisma, Next.js, React, zod
- `application/` — รับ `UseCaseContext` เท่านั้น ห้าม import Prisma client
- `infrastructure/` — implement port ด้วย Prisma
- `app/api/**` — thin: zod parse → เรียก use case → return

**Bounded contexts:** `inbound` `quality` `inventory` `picking` `transfer` `production` `counting`

### 3.1 UseCaseContext + UnitOfWork (แกนกลางของทั้งระบบ)

Use case คือ **plain function** ไม่ใช่ class:

```typescript
export async function createPickOrder(ctx: UseCaseContext, input: CreatePickOrderInput) { ... }
```

`UseCaseContext` = `{ uow, actor, clock, ids, calendar, config }` (`src/application/shared/UseCaseContext.ts`)
`uow` เปิด repository ทุกตัวผ่าน port: `locations` `materials` `stockReader` `stockWriter` `ledger` `inbound` `quality` `picking` `transfers` `production` `counting` `idempotency` `audit` `scanJournal`

- `src/infrastructure/di/container.ts` — composition root **ที่เดียว**; route handler import `container` ห้าม import repository ตรง
- `container.transaction(actor, work)` → `$transaction` ReadCommitted (maxWait 5s / timeout 15s), เลือก `Serializable` ได้ผ่าน options
- `container.query(actor, work)` → ไม่เปิด transaction, ตอบ `Cache-Control: no-store`
- `uow.scanJournal` bind กับ root client ตั้งใจ — scan ที่ fail ต้องรอด rollback
- Repository สร้างใหม่ต่อ transaction (`PrismaUnitOfWorkRunner.build`) — ห้าม share ข้าม transaction

### 3.2 Route handler pattern (ตามโค้ดจริง)

`handleMutation` / `handleQuery` ใน `src/infrastructure/http/handler.ts` ห่อ auth + transaction + try/catch ไว้แล้ว — **ห้ามเขียน try/catch หรือเรียก `getActor` ใน route เอง**

```typescript
// app/api/picks/route.ts
const schema = z.object({ materialId: z.string().min(1), requestedUnits: z.number().int().positive() });

export async function GET(request: Request) {
  return handleQuery(request, (ctx) => listPickOrders(ctx, { materialId: searchParam(request, "materialId") }));
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => {
      const idempotencyKey = requireIdempotencyKey(request);
      return createPickOrder(ctx, { ...(await readJson(request, schema)), idempotencyKey });
    },
    { status: 201 },
  );
}
```

Helper: `readJson(request, zodSchema)` · `requireIdempotencyKey(request)` · `searchParam(request, name)` — `src/infrastructure/http/request.ts`

### 3.3 Errors

- โยน `DomainError(code, message?, details?)` จาก domain/application เท่านั้น
- `src/domain/shared/errors/error-codes.ts` — `ERROR_CATALOG` เป็น registry **เดียว** ของ code → HTTP status + default message. เพิ่ม error ใหม่ = เพิ่มที่นี่ ห้าม hardcode status ใน route
- `src/infrastructure/http/error-mapper.ts` — จุดแปลง error → HTTP เดียว; map Prisma `P2002`/`P2025`/`P2034`; non-DomainError = 500 + log
- Response shape: `{ error: { code, message, details } }`

---

## 4. Domain Rules (มาจาก rm-wms — ห้ามเปลี่ยนโดยไม่มีเหตุผล)

### 4.1 FEFO

```
effectiveExpiry = openedExpiryAt ?? expiryAt

eligible เมื่อ:
  lot.status = READY_PICK                       // READY_PICK เท่านั้น
  AND lot.qcStatus ∈ { PASSED, PARTIALLY_PASSED }
  AND zone.isBlocked = false
  AND available (= onHand - reserved) > 0
  AND calendar.isPickable(effectiveExpiry, now) // หมดอายุ "วันนี้" = หยิบไม่ได้

sort: effectiveExpiry ASC → receivedAt ASC → lotNumber ASC → zoneNumber ASC
```

`RELEASED`/`AVAILABLE` **ไม่** eligible — ของหยิบได้ต้องผ่าน QC order เท่านั้น (ยืนยันใน `../mini-wms/rm-wms/lib/wms.test.ts`) ปรับได้ผ่าน `EligibilityPolicy`

- `FefoEligibility.reasonFor()` — authority เดียวของ "หยิบได้ไหม"; `isEligibleForExecution()` ยอมให้ `available = 0` เพราะของถูก reserve ไว้แล้ว แต่ status/QC/zone/expiry ยังต้องผ่าน
- `FefoAllocator` — pure planner, ไม่ persist ไม่ทำ reservation; shortage **return ไม่ throw** — caller ตัดสินใจ
- `FefoAllocator.planMatches()` — เช็ค plan ที่เก็บไว้ยังตรงกับ FEFO ตอนนี้ (ก่อน reserve)
- ห้าม duplicate FEFO ordering/eligibility ที่อื่นเด็ดขาด

### 4.2 State Machines

```
Receipt:    SESSION → ENTER_DETAILS → REVIEW → COMPLETED | CANCELLED
QC Order:   WAITING_FOR_QC → IN_INSPECTION → PASSED | FAILED | RETEST_REQUIRED | CANCELLED
Pick Order: DRAFT → PLANNED → RESERVED → IN_PROGRESS → COMPLETED | PARTIALLY_PICKED | CANCELLED
Transfer:   DRAFT → SOURCE_VERIFIED → DESTINATION_VERIFIED → RESERVED → READY_TO_CONFIRM → COMPLETED
```

Transition อยู่ใน entity method (`PickOrder`, `QualityOrder`, `StockTransfer`, `ReceivingSession`, `ProductionBatch`, `CountPlan`) — ห้าม scatter if/else ใน route

### 4.2.1 Lot disposition — removal (disposal)

```
READY_PICK  ──(cron reconcile-expiry)──> EXPIRED      ──(removal)──> REMOVED
PENDING_QC  ──(QC FAILED)─────────────> QC_REJECTED  ──(removal)──> REMOVED
```

`StockRemovalPolicy` (`src/domain/inventory/services/StockRemovalPolicy.ts`) = authority เดียวของ "ลบของออกได้ไหม"

```
removable เมื่อ:
  lot.status = QC_REJECTED
  OR lot.status = EXPIRED
  OR (calendar.isExpired(effectiveExpiry, now) AND status ∈ {READY_PICK, PENDING_QC, RETEST_REQUIRED, QUARANTINE, BLOCKED})
     // status EXPIRED เขียนโดย cron — ระหว่างรอ cron ของที่หมดอายุจริงต้องลบได้
AND onHand > 0
AND ทุก zone ของ lot ไม่มี reserved (pick reservation + transfer hold)
AND status ∉ {RETURN_*, REMOVAL_*, DISPOSAL_*, RETURNED, REMOVED, DISPOSED, CONSUMED}
AND status ≠ QC_IN_PROGRESS   // QC order ที่เปิดอยู่ต้องมีของให้ตรวจ
```

- ลบ **ทั้ง lot** (ทุก zone) ใน transaction เดียว — status เป็น fact ระดับ lot ลบครึ่งเดียวไม่ได้
- `reason` **บังคับ** 3–500 ตัวอักษร — ลงใน `InventoryTransaction.reason`
- ledger: `transactionType: "REMOVAL"` · `referenceType: "LOT_REMOVAL"` · 1 row ต่อ zone
- terminal status = `REMOVED` (ไม่ใช้ `DISPOSED` เพื่อให้รายงานไม่แตกเป็น 2 สถานะ)
- role: `QC_INSPECTOR` / `SUPERVISOR` (ADMIN ผ่านทุกอย่าง)
- QR scan = optional confirmation (material + container + zone ต้องตรงกับที่ lot อยู่) ไม่ใช่ location lookup
- ของที่ QC reject มี **2 ทางออก**: return to supplier (`ReturnPreparation`) หรือ removal — worklist โชว์ `openReturn` เตือน ไม่บล็อก
- API: `GET/POST /api/inventory/removals` (history / ลบ) · `GET /api/inventory/removals/candidates` (worklist) · UI `app/disposal/`

### 4.3 Reservation

```
reserve:  available -= qty, reserved += qty
confirm:  reserved -= qty, onHand -= qty
release:  reserved -= qty, available += qty
expire:   cron — app/api/cron/release-reservations
```

### 4.4 Optimistic locking

`version: Int @default(0)` บน `Lot`, `LotStockLine`, `ReceivingSession`, `QualityOrder`, `PickOrder`, `StockTransfer`, `ProductionBatch`, `CountPlan`, `CountTask`

`PrismaStockWriter` ใช้ raw SQL `WHERE id = ? AND version = ?` + arithmetic guard; affected rows = 0 → `OPTIMISTIC_LOCK_FAILURE`. Use case ต้องส่ง `expectedVersion` ที่อ่านมา

### 4.5 Idempotency

Mutation ที่สร้าง entity ใหม่: บังคับ header `Idempotency-Key` (`requireIdempotencyKey`) แล้ว

```typescript
const claim = await ctx.uow.idempotency.begin<T>({ scope: "picking.create", key, payload, actorId });
if (claim.outcome === "REPLAY") return claim.response;
// ...ทำงาน...
await ctx.uow.idempotency.complete({ scope, key, response, resourceId });
```

`scope` = `"{context}.{action}"` · payload ต่างแต่ key เดิม = `IDEMPOTENCY_CONFLICT` · `abandon()` ปล่อย key ที่ claim แล้วพัง

### 4.6 Quantity

`Units` value object (`src/domain/shared/value-objects/Units.ts`) — integer-based, ห้าม float arithmetic ใน domain. Prisma ใช้ `Decimal`

---

## 5. Auth / RBAC

- `src/infrastructure/auth/actor.ts` — authentication boundary เดียว
- `AUTH_DISABLED=true` (dev): stub actor + override ผ่าน `x-ffm-actor-id` / `x-ffm-actor-role` — honour **แค่ใน mode นี้** ห้ามทำให้กลายเป็น production bypass
- `AUTH_DISABLED=false`: cookie session (`AUTH_SECRET` ≥ 16 chars) + อ่าน user ทุก request เพื่อให้ deactivate มีผลทันที
- Authorization ทำใน domain: `requireRole(ctx.actor, [...])`
- Roles: `RECEIVER` `QC_INSPECTOR` `WAREHOUSE_OPERATOR` `SUPERVISOR` `ADMIN`

---

## 6. Workflow

**ก่อนเขียนโค้ด:** อ่าน reference ที่เกี่ยวข้องใน `../mini-wms/rm-wms/lib/` (behavior + edge cases + tests) → วางแผน layer → 1 bounded context ต่อ task

**ลำดับ implement:** domain + unit test → port interface + use case → Prisma repository + mapper → route handler → UI

**หลังแก้:** `npm run lint && npm run typecheck && npm test && npm run build`

**ห้าม (unless user asks):**
- commit / push
- สร้าง markdown ไฟล์ใหม่
- import Prisma ใน `domain/` หรือ `application/`
- duplicate FEFO logic นอก `FefoAllocator` / `FefoEligibility`
- เขียน try/catch หรือ `getActor` ใน route handler เอง (ใช้ `handleMutation`/`handleQuery`)
- over-engineer (helper 1-2 บรรทัด, abstraction ใช้ครั้งเดียว)
- เปลี่ยน API contract ที่มี consumer แล้วโดยไม่ migrate

---

## 7. Reference Map — rm-wms → ffm

| Concern | rm-wms | ffm |
|---------|--------|-----|
| FEFO | `lib/wms.ts`, `lib/fefo-eligibility.ts` | `src/domain/inventory/services/Fefo{Allocator,Eligibility}.ts` |
| Inbound | `lib/inbound.ts` | `src/{domain,application}/inbound/` |
| QC | `lib/quality-control.ts` | `src/{domain,application}/quality/` |
| Picking | `lib/picking.ts` | `src/{domain,application}/picking/` |
| Transfer | `lib/stock-transfer.ts` | `src/{domain,application}/transfer/` |
| QR | `lib/qr.ts` | `src/domain/shared/value-objects/LocationQr.ts` |
| Disposal/removal | — (ใหม่ ไม่มีใน rm-wms) | `src/domain/inventory/services/StockRemovalPolicy.ts` |
| Tests | `lib/*.test.ts` | `tests/domain/` |

---

## 8. Testing

```
tests/domain/**        unit, no DB — 11 files / 109 tests
tests/e2e/*.api.spec   HTTP contract ผ่าน DB จริง
tests/e2e/*.ui.spec    operator screens (Chromium)
```

Playwright: `fullyParallel: false`, `workers: 1`, รันบน production build (`next start :3311`) เพราะ Next 16 ยอม dev server เดียวต่อ directory

**Rule:** use case ใหม่ต้องมี domain unit test ก่อน integration test

---

## 9. UI

- Mobile-first (scan flow) · sidebar nav ตาม bounded context (`app/_components/AppShell.tsx`)
- Charts: `recharts` ใน `app/_components/charts.tsx` เท่านั้น — สีมาจาก token `--chart-*` ใน `globals.css` (validate แล้วต่อ theme)
  - 3 palette 3 หน้าที่ ห้ามผสม: `status-*` = สถานะของ (good/warning/critical) · `horizon-*` = ordinal ramp สีเดียว (bucket มีลำดับ) · `series-*` = categorical (คนละ series)
  - dark mode ของ `horizon-*` **กลับด้าน** ตั้งใจ — urgency = contrast กับพื้น ไม่ใช่ "เข้มกว่า"
  - กฎ: grid เส้นทึบ hairline (ห้าม dashed) · ห้าม 2 แกน y · legend เมื่อ ≥2 series · ช่องว่าง 2px ระหว่าง stacked fill (`stroke="var(--surface)"`) · ทุก chart มี data table ใต้กราฟ
  - ตัวเลขบน chart ต้อง render ได้ทุกแถว — stacked bar ที่ segment ท้ายเป็น 0 จะไม่มี mark ให้ `LabelList` เกาะ (ใส่ยอดรวมใน axis tick แทน)
- Shared primitives: `app/_components/ui.tsx` · scan: `QrScanner.tsx` (zxing + manual fallback) · fetch: `app/_lib/api.ts`
- Active receiving session → block navigation

---

## 10. Status

Core modules: inbound/receiving, quality control, inventory/FEFO picking, stock transfer, disposal/removal, auth/RBAC, cron (release-reservations, reconcile-expiry), UI ทุกโมดูลที่เหลือ, E2E api + ui

**Out of scope (removed):** production batch, cycle count, expiry report

Master data: 5 materials · 5 containers · 6 zones each (30 zones) · Sacks 30/zone (180/ตู้) · Cartons 40/zone (240/ตู้)

> `IMPLEMENTATION_PLAN.md` §3 และ `FULFILLMENT_ARCHITECTURE.md` เขียนไว้ตอน Phase 1 — ส่วน "ยังไม่ทำ" ล้าสมัย ใช้อ่าน design rationale/DoD ได้ แต่ยึดโค้ดจริงเป็นหลัก
