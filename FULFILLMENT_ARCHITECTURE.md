# FEFO Raw-Material WMS — Reverse-Engineering & Extension Plan

> **เป้าหมาย:** ต่อยอด `rm-wms` ให้เป็นระบบ fulfillment แบบ production-grade ด้วย **Next.js 16 + MySQL (Prisma)** โดยยึด **Clean Architecture** และ **SOLID**  
> **ผลลัพธ์:** เอกสารนี้ใช้เป็น master prompt / runbook สำหรับ developer หรือ AI agent ในการ implement ทีละ phase

---

## 1. สรุปสถานะปัจจุบัน (As-Is)

### 1.1 Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 16 App Router, React 19, Tailwind CSS 4 |
| Backend | Route Handlers (`app/api/**/route.ts`) |
| Database | MySQL/MariaDB via Prisma 6 |
| Test | Vitest |
| QR | `@zxing/browser` + manual fallback |

### 1.2 Bounded Contexts ที่ implement แล้ว

```
┌─────────────────────────────────────────────────────────────────┐
│                     rm-wms (Raw Material WMS)                   │
├─────────────┬─────────────┬─────────────┬──────────────┬────────┤
│  Inbound    │  Quality    │  Inventory  │  Picking     │ Transfer│
│  Receiving  │  Control    │  Overview   │  (FEFO)      │         │
└─────────────┴─────────────┴─────────────┴──────────────┴────────┘
         │              │              │              │
         └──────────────┴──────────────┴──────────────┘
                    StockUnit / ZoneLotInventory
                    FEFO eligibility engine
```

| Module | Route | Domain Logic | DB |
|--------|-------|--------------|-----|
| Container Overview | `/containers` | `lib/container-inventory.ts`, `lib/container-overview.ts` | ✅ Prisma |
| Receiving / Inbound | `/receiving`, `/inbound` | `lib/inbound.ts`, `lib/active-receiving-server.ts` | ✅ Prisma |
| Quality Control | `/quality-control` | `lib/quality-control.ts`, `lib/expired-stock.ts`, `lib/stock-removal.ts` | ✅ Prisma |
| FEFO Picking | `/picking`, `/fefo-picking` | `lib/picking.ts`, `lib/fefo-eligibility.ts`, `lib/wms.ts` | ⚠️ Hybrid (memory + DB) |
| Stock Transfer | `/stock-transfers` | `lib/stock-transfer.ts`, `lib/zone-capacity.ts` | ✅ Prisma |

### 1.3 จุดอ่อนที่ต้อง refactor (Technical Debt)

1. **Hybrid persistence** — `lib/store.ts` และ `lib/picking.ts` ยังใช้ in-memory state (`globalThis.__rmWmsPickingState`) คู่กับ Prisma
2. **Fat lib modules** — business logic + serialization + Prisma queries อยู่ในไฟล์เดียว (เช่น `quality-control.ts` ~680 บรรทัด)
3. **ไม่มี Auth/RBAC** — actor เป็น hard-coded string (`qc-inspector`, `warehouse-operator`)
4. **ไม่มี explicit Repository interfaces** — domain ผูกติด Prisma โดยตรง
5. **Dual inventory model** — `StockUnit` (legacy) + `ZoneLotInventory`/`Lot` (canonical) ยัง coexist
6. **ไม่มี outbound fulfillment** — picking ไป production area แต่ยังไม่มี shipment/dispatch layer

---

## 2. Target Architecture — Clean Architecture

### 2.1 Layer Diagram

```
┌──────────────────────────────────────────────────────────────┐
│  Presentation (Next.js)                                      │
│  app/**/page.tsx  •  *Client.tsx  •  app/api/**/route.ts     │
│  ─ แค่ parse request, auth check, map DTO, return response   │
└────────────────────────────┬─────────────────────────────────┘
                             │ depends on
┌────────────────────────────▼─────────────────────────────────┐
│  Application (Use Cases)                                     │
│  src/application/{context}/use-cases/*.ts                      │
│  ─ orchestrate domain + ports, ไม่รู้จัก HTTP/Prisma          │
└────────────────────────────┬─────────────────────────────────┘
                             │ depends on
┌────────────────────────────▼─────────────────────────────────┐
│  Domain                                                        │
│  src/domain/{context}/entities, value-objects, services, errors│
│  ─ pure TypeScript, ไม่ import framework                       │
└────────────────────────────▲─────────────────────────────────┘
                             │ implements
┌────────────────────────────┴─────────────────────────────────┐
│  Infrastructure                                                │
│  src/infrastructure/prisma/repositories/*.ts                   │
│  src/infrastructure/prisma/unit-of-work.ts                     │
└──────────────────────────────────────────────────────────────┘
```

### 2.2 โครงสร้างโฟลเดอร์เป้าหมาย (ค่อยๆ migrate จาก `lib/`)

```
rm-wms/
├── app/                          # Presentation — ไม่เปลี่ยน route structure
├── src/
│   ├── domain/
│   │   ├── inventory/
│   │   │   ├── entities/StockLot.ts
│   │   │   ├── value-objects/Quantity.ts
│   │   │   ├── services/FefoAllocator.ts
│   │   │   └── errors/InventoryErrors.ts
│   │   ├── inbound/
│   │   ├── quality/
│   │   ├── picking/
│   │   └── transfer/
│   ├── application/
│   │   ├── picking/
│   │   │   ├── use-cases/CreatePickOrder.ts
│   │   │   ├── use-cases/VerifyPickAllocation.ts
│   │   │   └── ports/IPickRepository.ts
│   │   └── ...
│   └── infrastructure/
│       ├── prisma/
│       │   ├── repositories/PrismaPickRepository.ts
│       │   └── mappers/StockLotMapper.ts
│       └── di/container.ts
├── lib/                          # legacy — deprecate ทีละ module
└── prisma/
```

### 2.3 SOLID Mapping

| Principle | การนำไปใช้ใน rm-wms |
|-----------|---------------------|
| **S** — Single Responsibility | แยก `FefoAllocator` (คำนวณลำดับ lot) ออกจาก `PickRepository` (persist) และ `PickRouteHandler` (HTTP) |
| **O** — Open/Closed | ใช้ `IInventorySource` interface รองรับทั้ง `StockUnit` และ `ZoneLotInventory` โดยไม่แก้ FEFO core |
| **L** — Liskov Substitution | Repository implementations ต้องคืน domain entity เดียวกัน ไม่ leak Prisma types ขึ้น application layer |
| **I** — Interface Segregation | แยก `IStockReader`, `IStockWriter`, `IReservationService` แทน `IWmsStore` monolith |
| **D** — Dependency Inversion | Use case inject `IPickRepository` ผ่าน constructor/factory ไม่ import `@/lib/prisma` โดยตรง |

---

## 3. Domain Model — Fulfillment Flow (End-to-End)

### 3.1 Happy Path (โรงงานไอศกรีม)

```mermaid
flowchart LR
    PO[Purchase Order] --> RCV[Receiving]
    RCV --> QC[Quality Control]
    QC -->|PASS| INV[Released Inventory]
    QC -->|FAIL| RET[Return / Disposal]
    INV --> PICK[FEFO Pick to Production]
    PICK --> PROD[Production Batch]
    PROD --> FG[Finished Goods]
```

### 3.2 Aggregate Roots & State Machines

#### Inbound Receipt (✅ มีแล้ว — ต้อง consolidate)

```
SESSION → ENTER_DETAILS → REVIEW → COMPLETED | CANCELLED
```

#### Quality Order (✅ มีแล้ว)

```
WAITING_FOR_QC → IN_INSPECTION → PASSED | FAILED | RETEST_REQUIRED | CANCELLED
                              └→ PARTIALLY_PASSED
```

#### Pick Order (⚠️ ต้อง migrate ไป DB)

```
DRAFT → PLANNED → RESERVED → IN_PROGRESS → COMPLETED | PARTIALLY_PICKED | CANCELLED | EXCEPTION
```

#### Stock Transfer (✅ มีแล้ว)

```
DRAFT → SOURCE_VERIFIED → DESTINATION_VERIFIED → RESERVED → READY_TO_CONFIRM → COMPLETED
```

### 3.3 FEFO Rules (Domain Service — อย่า duplicate)

```typescript
// src/domain/inventory/services/FefoAllocator.ts
effectiveExpiry = openedExpiryAt ?? expiryAt
eligible when:
  status ∈ { RELEASED, READY_PICK, AVAILABLE }
  AND qcPassed = true
  AND availableQuantity > 0
  AND NOT past effectiveExpiry
sort by: effectiveExpiry ASC → receivedAt ASC → internalLot ASC
```

Logic ปัจจุบัน: `lib/fefo-eligibility.ts`, `lib/wms.ts` → **extract เป็น domain service แล้ว deprecate duplicate**

---

## 4. Extension Roadmap — 6 Phases

### Phase 0: Foundation & Inventory Unification (สัปดาห์ 1–2)

**เป้าหมาย:** รวม dual model, ตั้ง clean architecture scaffold

| Task | File ที่เกี่ยวข้อง |
|------|-------------------|
| สร้าง `src/domain`, `src/application`, `src/infrastructure` scaffold | ใหม่ |
| Extract `FefoAllocator` จาก `lib/wms.ts` | `src/domain/inventory/services/` |
| สร้าง `IUnitOfWork` + Prisma transaction wrapper | `src/infrastructure/prisma/unit-of-work.ts` |
| Migrate `ZoneLotInventory` เป็น source of truth | `scripts/sync-zone-lot-inventory.ts` (มีแล้ว) |
| Deprecate in-memory picking state | `lib/picking.ts` → Prisma `PickList`/`PickAllocation` |

**Definition of Done:**
- [ ] `npm test` ผ่านทั้งหมด
- [ ] Pick order persist ใน MySQL หลัง restart server
- [ ] ไม่มี `globalThis.__rmWmsPickingState`

---

### Phase 1: Repository Layer & Auth Stub (สัปดาห์ 2–3)

**เป้าหมาย:** แยก persistence ออกจาก business logic, เตรียม RBAC

| Task | Detail |
|------|--------|
| `PrismaInboundRepository` | wrap `lib/inbound.ts` queries |
| `PrismaQualityRepository` | wrap `lib/quality-control.ts` |
| `PrismaPickRepository` | wrap picking + reservation |
| `PrismaTransferRepository` | wrap `lib/stock-transfer.ts` |
| Auth middleware stub | `middleware.ts` + `ActorContext` จาก header/session |
| Idempotency middleware | reuse pattern จาก `POST /api/pick-lists` |

**Roles ที่ต้องรองรับ:**

```
RECEIVER | QC_INSPECTOR | WAREHOUSE_OPERATOR | SUPERVISOR | ADMIN
```

---

### Phase 2: Production Issue & Batch Traceability (สัปดาห์ 3–4)

**เป้าหมาย:** เชื่อม picking → production batch (fulfillment upstream)

#### Schema เพิ่ม (Prisma migration)

```prisma
model ProductionBatch {
  id            String   @id @default(cuid())
  batchNumber   String   @unique
  productSku    String   // finished goods SKU
  plannedQty    Decimal  @db.Decimal(12, 3)
  status        ProductionBatchStatus
  scheduledAt   DateTime
  startedAt     DateTime?
  completedAt   DateTime?
  materialIssues MaterialIssue[]
}

model MaterialIssue {
  id              String @id @default(cuid())
  batchId         String
  pickListId      String @unique
  materialId      String
  issuedQuantity  Decimal @db.Decimal(12, 3)
  issuedAt        DateTime
  issuedBy        String
  batch           ProductionBatch @relation(...)
  pickList        PickList @relation(...)
}
```

#### Use Cases

- `CreateProductionBatch` — supervisor สร้าง batch + BOM requirements
- `IssueMaterialsForBatch` — auto-create pick orders จาก BOM
- `ConfirmMaterialIssue` — เมื่อ pick complete → link lot ไป batch (traceability)

---

### Phase 3: Cycle Count & Adjustment (สัปดาห์ 4–5)

**เป้าหมาย:** ปิด gap inventory accuracy

```
CountPlan → CountTask (per zone) → Scan & Count → Variance Review → Adjustment Transaction
```

- Reuse QR scan pattern จาก inbound/transfer
- Adjustment ต้องผ่าน `InventoryTransaction` + `AuditLog`
- Block zone ระหว่าง count (reuse `Zone.isBlocked`)

---

### Phase 4: Expiry & Disposition Automation (สัปดาห์ 5–6)

**เป้าหมาย:** ต่อยอด `lib/expired-stock.ts` ให้ครบ

| Feature | Status |
|---------|--------|
| Auto-reconcile expired stock | ✅ partial |
| Disposition workflow | ✅ partial |
| Scheduled job (cron) | ❌ ต้องเพิ่ม |
| Alert dashboard | ❌ ต้องเพิ่ม |

เพิ่ม `app/api/cron/reconcile-expiry/route.ts` (protected by secret) เรียก `reconcileExpiredStock()`

---

### Phase 5: E2E Testing & Observability (สัปดาห์ 6–7)

- Playwright flows: Receiving → QC Pass → Pick → Complete
- Integration tests กับ MySQL test container
- Structured audit trail query API
- Error codes standardization (ดู section 6)

---

## 5. API Contract Conventions

### 5.1 Route Handler Template

```typescript
// app/api/{resource}/route.ts — Presentation layer ONLY
import { NextRequest, NextResponse } from "next/server";
import { getActor } from "@/src/infrastructure/auth/actor";
import { createPickOrder } from "@/src/application/picking/use-cases/CreatePickOrder";
import { prismaUnitOfWork } from "@/src/infrastructure/di/container";

export async function POST(request: NextRequest) {
  try {
    const actor = await getActor(request);
    const body = await request.json();
    const idempotencyKey = request.headers.get("Idempotency-Key") ?? undefined;

    const result = await prismaUnitOfWork.run(async (uow) =>
      createPickOrder(uow, { ...body, actor, idempotencyKey })
    );

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return mapDomainErrorToResponse(error);
  }
}
```

### 5.2 Error Response Format

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Cannot allocate 120 kg of milk; only 100 kg available.",
    "details": { "productId": "milk", "requested": 120, "available": 100 }
  }
}
```

### 5.3 Idempotency

ทุก mutation ที่สร้าง entity ใหม่ **ต้อง** รับ `Idempotency-Key` header และ persist ใน DB (pattern มีแล้วใน `PickList`, `QualityOrder`, `StockTransfer`)

---

## 6. Standard Error Codes (Domain)

| Code | HTTP | Context |
|------|------|---------|
| `MATERIAL_NOT_FOUND` | 404 | Master data |
| `LOCATION_NOT_FOUND` | 404 | QR scan |
| `INSUFFICIENT_STOCK` | 409 | Pick/Transfer |
| `FEFO_SEQUENCE_ERROR` | 409 | Pick execution order |
| `ZONE_CAPACITY_EXCEEDED` | 409 | Inbound/Transfer |
| `QC_NOT_PASSED` | 409 | Pick blocked |
| `INSPECTOR_PERMISSION_REQUIRED` | 403 | QC RBAC |
| `RECEIPT_IN_PROGRESS` | 409 | Active receiving guard |
| `IDEMPOTENCY_CONFLICT` | 409 | Duplicate key, different payload |
| `OPTIMISTIC_LOCK_FAILURE` | 409 | Concurrent update |

---

## 7. Database Strategy (MySQL)

### 7.1 Transaction Pattern

```typescript
// src/infrastructure/prisma/unit-of-work.ts
export async function runInTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait: 5000,
    timeout: 10000,
  });
}
```

### 7.2 Optimistic Locking

ใช้ `version` field (มีแล้วใน `QualityOrder`, `ZoneLotInventory`) — update ด้วย:

```sql
UPDATE ZoneLotInventory SET quantityUnits = ?, version = version + 1
WHERE id = ? AND version = ?
-- affected rows = 0 → OPTIMISTIC_LOCK_FAILURE
```

### 7.3 Reservation Pattern (มีแล้ว — standardize)

```
reserve: available -= qty, reserved += qty
confirm: reserved -= qty, onHand -= qty (issue)
release: reserved -= qty, available += qty
expire:  cron job release expired reservations
```

---

## 8. Master Prompts — Copy & Paste สำหรับ AI Agent

### Prompt 0: Context Bootstrap

```
You are working on rm-wms — a FEFO raw-material warehouse system at /rm-wms.
Stack: Next.js 16 App Router, React 19, Prisma 6, MySQL, Vitest.
Read FULFILLMENT_ARCHITECTURE.md before any changes.

Rules:
- Follow Clean Architecture: domain → application → infrastructure → presentation
- Never import Prisma in domain/ or application/ layers
- Match existing conventions in lib/ until migrated
- Minimize diff scope; one bounded context per PR
- Run: npm run typecheck && npm test after changes
- Do NOT commit unless asked
```

---

### Prompt 1: Phase 0 — Extract FefoAllocator

```
Task: Extract FEFO allocation logic into clean architecture domain layer.

1. Read lib/wms.ts, lib/fefo-eligibility.ts, lib/picking.ts
2. Create src/domain/inventory/
   - value-objects/Quantity.ts (Decimal-safe arithmetic)
   - entities/PickableLot.ts
   - services/FefoAllocator.ts with allocate(requestedQty, lots[]) → AllocationResult
   - errors/InventoryErrors.ts
3. Write unit tests in src/domain/inventory/services/FefoAllocator.test.ts
   - port test cases from lib/wms.test.ts
4. Update lib/picking.ts to delegate to FefoAllocator (adapter pattern)
5. Do NOT change API contracts or UI

Acceptance:
- All existing vitest tests pass
- New domain tests cover: multi-lot split, shortage, expiry tie-break, QC filter
```

---

### Prompt 2: Phase 0 — Migrate Picking to Prisma

```
Task: Remove in-memory picking state; persist PickList/PickAllocation in MySQL.

1. Read prisma/schema.prisma models PickList, PickAllocation
2. Read lib/picking.ts — map all state.orders operations to Prisma
3. Create src/application/picking/ports/IPickRepository.ts
4. Create src/infrastructure/prisma/repositories/PrismaPickRepository.ts
5. Create use cases:
   - CreatePickOrder
   - ReservePickOrder
   - StartPickExecution
   - VerifyPickLocation
   - VerifyPickLot
   - ConfirmPickAllocation
   - CancelPickOrder
6. Update app/api/picks/** routes to call use cases
7. Remove globalThis.__rmWmsPickingState

Acceptance:
- Create pick → restart server → pick still exists
- FEFO sequence enforced on verify/confirm
- Idempotency-Key on POST /api/picks works
- picking-execution-source.test.ts passes
```

---

### Prompt 3: Phase 1 — Repository Extraction (QC Module)

```
Task: Refactor lib/quality-control.ts into clean architecture layers.

1. Domain: src/domain/quality/
   - entities/QualityOrder.ts (state machine methods: start, pass, fail, retest)
   - value-objects/InspectionResult.ts
   - errors/QualityControlError.ts (move from lib)
2. Application: src/application/quality/use-cases/
   - StartInspection, SaveResults, PassOrder, FailOrder, PartialPass, RequestRetest
3. Infrastructure: PrismaQualityRepository implements IQualityRepository
4. Keep app/api/quality-control/** routes; thin handlers only
5. lib/quality-control.ts becomes re-export shim (deprecated) for one release

Constraints:
- Preserve all existing error codes
- Preserve partial-pass and stock removal side effects
- Transaction boundaries: pass/fail must atomic update stock + QC order
```

---

### Prompt 4: Phase 2 — Production Batch & Material Issue

```
Task: Add production batch traceability linked to pick orders.

1. Add Prisma migration for ProductionBatch, MaterialIssue, BatchBomLine
2. Domain: src/domain/production/
   - entities/ProductionBatch.ts
   - services/BomExplosion.ts (materialId → required qty)
3. Application use cases:
   - CreateProductionBatch
   - ExplodeBomAndCreatePicks (creates PickList per material)
   - ConfirmBatchMaterialIssue (on pick complete)
4. API:
   - POST /api/production/batches
   - GET /api/production/batches/[batchId]
   - POST /api/production/batches/[batchId]/issue-materials
5. UI: app/production/page.tsx — list batches, link to picks

Acceptance:
- Batch shows which lots were issued (traceability query)
- Pick complete auto-updates MaterialIssue.issuedQuantity
```

---

### Prompt 5: Phase 3 — Cycle Count Module

```
Task: Implement cycle count workflow reusing QR scan patterns.

1. Schema: CountPlan, CountTask, CountLine, CountVariance
2. Domain state machine: PLANNED → IN_PROGRESS → REVIEW → POSTED | CANCELLED
3. Reuse lib/qr.ts for location scan
4. Block zone (Zone.isBlocked=true) during active count task
5. Variance > threshold requires SUPERVISOR approval
6. Posted variances create InventoryTransaction type ADJUSTMENT
7. UI: app/cycle-count/ with mobile-friendly scan flow

Reference existing patterns from:
- lib/inbound.ts (scan-location)
- lib/stock-transfer.ts (verify-lot, confirm)
```

---

### Prompt 6: Auth.js + RBAC

```
Task: Add authentication and role-based authorization.

1. Install and configure Auth.js (NextAuth v5) with credentials or OAuth provider
2. Create src/infrastructure/auth/
   - ActorContext { userId, role, displayName }
   - requireRole(roles[]) middleware helper
3. Protect app/api/** mutation routes
4. Map roles:
   - RECEIVER: inbound mutations
   - QC_INSPECTOR: quality-control mutations
   - WAREHOUSE_OPERATOR: picking, transfer
   - SUPERVISOR: cancel, reopen, approve variance
   - ADMIN: all
5. Replace hard-coded DEFAULT_ACTOR strings
6. Add actorId to AuditLog entries

Do NOT break demo mode: allow AUTH_DISABLED=true env for local dev
```

---

### Prompt 7: Full Regression & Playwright

```
Task: Add Playwright E2E tests for critical warehouse flows.

Setup:
- docker-compose MySQL test instance
- npm run db:setup before tests
- Seed deterministic fixtures

Flows to test:
1. Receiving: scan location → enter details → confirm → QC order created
2. QC: start → fill results → pass → stock status READY_PICK
3. Pick: create → reserve → start → verify location → verify lot → confirm → complete
4. Transfer: create → scan source → select lot → scan destination → confirm
5. Negative: pick fails FEFO sequence, insufficient stock returns 409

File: tests/e2e/warehouse-flows.spec.ts
CI: add to GitHub Actions with mysql service container
```

---

## 9. UI Extension Checklist

| Page | สถานะ | ต่อยอด |
|------|-------|--------|
| `/containers` | ✅ | เพิ่ม filter by expiry, QC status |
| `/receiving` | ✅ | เพิ่ม PO lookup |
| `/quality-control` | ✅ | เพิ่ม bulk assign |
| `/picking` | ⚠️ | migrate state → DB, เพิ่ม batch link |
| `/stock-transfers` | ✅ | — |
| `/production` | ❌ | Phase 2 |
| `/cycle-count` | ❌ | Phase 3 |
| `/reports/traceability` | ❌ | Phase 2 — lot → batch → FG |

Sidebar update (`app/components/WarehouseSidebar.tsx`):

```typescript
{ href: "/production", label: "Production Issue", marker: "B" },
{ href: "/cycle-count", label: "Cycle Count", marker: "N" },
{ href: "/reports/traceability", label: "Traceability", marker: "X" },
```

---

## 10. Testing Strategy

```
         ┌─────────────────┐
         │  E2E Playwright │  ← few, critical paths
         └────────┬────────┘
                  │
         ┌────────▼────────┐
         │ Integration     │  ← API routes + MySQL
         │ (vitest + db)   │
         └────────┬────────┘
                  │
         ┌────────▼────────┐
         │ Domain Unit     │  ← FefoAllocator, state machines
         │ (vitest, no db) │
         └─────────────────┘
```

**Rule:** ทุก use case ใหม่ต้องมี domain unit test ก่อน integration test

---

## 11. Migration Strategy (lib/ → src/)

ไม่ refactor ทีเดียว — ใช้ **Strangler Fig Pattern**:

1. สร้าง domain service ใหม่
2. ให้ `lib/*.ts` เรียก domain service (adapter)
3. ย้าย use case ไป `src/application/`
4. ย้าย Prisma queries ไป `src/infrastructure/`
5. Route handler เรียก use case โดยตรง
6. ลบ `lib/*.ts` เมื่อไม่มี import

```typescript
// lib/picking.ts — transitional adapter
/** @deprecated use src/application/picking/use-cases/CreatePickOrder */
export async function createPick(...) {
  return createPickOrder(container.unitOfWork, ...);
}
```

---

## 12. Environment & Local Dev

```bash
# .env
DATABASE_URL="mysql://root:@localhost:3306/fefo_wms"
AUTH_DISABLED=true          # Phase 1+: skip auth in dev
IDEMPOTENCY_TTL_HOURS=24

# Setup
docker compose up -d        # MySQL
npm run db:setup            # generate + push + seed + verify
npm run dev
```

---

## 13. Priority Matrix

| Priority | Item | Impact | Effort |
|----------|------|--------|--------|
| P0 | Migrate picking to DB | Data loss on restart | M |
| P0 | Extract FefoAllocator | Foundation for all modules | S |
| P1 | Repository layer | Maintainability | L |
| P1 | Auth/RBAC | Production readiness | M |
| P2 | Production batch traceability | Fulfillment core | L |
| P2 | Cycle count | Inventory accuracy | M |
| P3 | Playwright E2E | Regression safety | M |
| P3 | Expiry cron automation | Operational | S |

---

## 14. Quick Reference — Key Files

| Concern | Current Location | Target Location |
|---------|-----------------|-----------------|
| FEFO logic | `lib/wms.ts`, `lib/fefo-eligibility.ts` | `src/domain/inventory/services/FefoAllocator.ts` |
| Picking | `lib/picking.ts` | `src/application/picking/` |
| Inbound | `lib/inbound.ts` | `src/application/inbound/` |
| QC | `lib/quality-control.ts` | `src/application/quality/` |
| Transfer | `lib/stock-transfer.ts` | `src/application/transfer/` |
| DB client | `lib/prisma.ts` | `src/infrastructure/prisma/client.ts` |
| Legacy store | `lib/store.ts` | **DELETE** after Phase 0 |
| Schema | `prisma/schema.prisma` | + production, cycle count models |
| Seed | `prisma/seed.ts` | extend with batch fixtures |

---

*Document version: 1.0 — generated for rm-wms reverse-engineering sprint*
