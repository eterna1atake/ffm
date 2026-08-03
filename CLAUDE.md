@AGENTS.md

# FFM — Fulfillment Warehouse Management System

AI agent instructions สำหรับโปรเจกต์ **ffm** (Fulfillment / FEFO WMS)  
Reverse-engineer จาก reference implementation ที่ `../mini-wms/rm-wms` แล้ว rebuild ด้วย **Clean Architecture + SOLID** ตั้งแต่ต้น

---

## 1. โปรเจกต์นี้คืออะไร

**ffm** คือระบบควบคุมคลังวัตถุดิบแบบ FEFO สำหรับโรงงาน (use case หลัก: ไอศกรีม) ครอบคลุม flow:

```
Purchase Order → Receiving → Quality Control → Released Inventory
  → FEFO Picking → Production Batch → Finished Goods
```

| โปรเจกต์ | บทบาท |
|----------|--------|
| **`ffm`** (repo นี้) | Greenfield rebuild — architecture ถูกต้องตั้งแต่แรก |
| **`../mini-wms/rm-wms`** | Reference implementation — อ่าน behavior/domain rules จากที่นี่ |

**อ่านก่อน implement ทุกครั้ง:**
- `../mini-wms/rm-wms/FULFILLMENT_ARCHITECTURE.md` — master plan, phases, prompts
- โค้ด reference ใน `../mini-wms/rm-wms/lib/` และ `app/api/`

---

## 2. Tech Stack (เป้าหมาย)

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 16 App Router, React 19, Tailwind CSS 4 |
| Backend | Route Handlers (`app/api/**/route.ts`) |
| Database | **MySQL / MariaDB** via Prisma 6 |
| Test | Vitest |
| QR Scan | `@zxing/browser` + manual fallback |

**Next.js:** อ่าน guide ใน `node_modules/next/dist/docs/` ก่อนเขียนโค้ด — API อาจต่างจาก training data (ดู `AGENTS.md`)

---

## 3. Architecture Rules (บังคับ)

### 3.1 Clean Architecture Layers

```
Presentation   app/**, *Client.tsx, app/api/**/route.ts
Application    src/application/{context}/use-cases/, ports/
Domain         src/domain/{context}/entities, value-objects, services, errors
Infrastructure src/infrastructure/prisma/repositories/, mappers/, di/
```

**Dependency rule — ห้ามละเมิด:**
- `domain/` — pure TypeScript, **ห้าม** import Prisma, Next.js, React
- `application/` — orchestrate use cases, **ห้าม** import Prisma client โดยตรง
- `infrastructure/` — implement ports ด้วย Prisma
- `app/api/**` — thin handlers เท่านั้น: parse request → call use case → map response

### 3.2 SOLID ในโปรเจกต์นี้

| Principle | กฎปฏิบัติ |
|-----------|-----------|
| **S** | 1 class/function = 1 responsibility (เช่น `FefoAllocator` ไม่ persist DB) |
| **O** | extend ด้วย interface (`IInventorySource`) ไม่แก้ core FEFO |
| **L** | repository ทุกตัว return domain entity เดียวกัน |
| **I** | แยก port เล็กๆ (`IStockReader`, `IStockWriter`) ไม่ทำ god interface |
| **D** | use case inject port ผ่าน constructor/factory |

### 3.3 Bounded Contexts

```
inbound/     Receiving, receipt session, zone capacity
quality/     QC orders, inspection, returns, removals, expired stock
inventory/   Container overview, lot, zone, FEFO eligibility
picking/     Pick order, allocation, execution, reservation
transfer/    Stock transfer between zones/containers
production/  Batch, BOM, material issue (Phase 2+)
```

---

## 4. โครงสร้างโฟลเดอร์

```
ffm/
├── app/                              # Presentation
│   ├── api/{context}/**/route.ts
│   ├── {module}/page.tsx
│   └── components/
├── src/
│   ├── domain/
│   │   └── {context}/
│   │       ├── entities/
│   │       ├── value-objects/
│   │       ├── services/
│   │       └── errors/
│   ├── application/
│   │   └── {context}/
│   │       ├── use-cases/
│   │       └── ports/
│   └── infrastructure/
│       ├── prisma/
│       │   ├── client.ts
│       │   ├── unit-of-work.ts
│       │   ├── repositories/
│       │   └── mappers/
│       ├── auth/
│       └── di/container.ts
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── tests/
│   ├── domain/
│   └── e2e/
├── docker-compose.yml
└── .env.example
```

---

## 5. Domain Rules (copy จาก rm-wms — ห้ามเปลี่ยนโดยไม่มีเหตุผล)

### 5.1 FEFO Allocation

```
effectiveExpiry = openedExpiryAt ?? expiryAt

eligible when:
  lot.status = READY_PICK                 // READY_PICK เท่านั้น
  AND lot.qcStatus ∈ { PASSED, PARTIALLY_PASSED }
  AND zone.isBlocked = false
  AND availableUnits (= onHand - reserved) > 0
  AND effectiveExpiry ยังเหลืออย่างน้อย 1 วันคลัง   // หมดอายุ "วันนี้" = หยิบไม่ได้

sort by: effectiveExpiry ASC → receivedAt ASC → lotNumber ASC → zoneNumber ASC
```

`RELEASED`/`AVAILABLE` **ไม่** eligible — ยืนยันด้วย test ของ reference (`../mini-wms/rm-wms/lib/wms.test.ts`)
ของจะหยิบได้ต้องผ่าน QC order เท่านั้น ปรับได้ผ่าน `EligibilityPolicy`

Implement ที่ `src/domain/inventory/services/FefoAllocator.ts` + `FefoEligibility.ts` — **ที่เดียว** ห้าม duplicate logic

### 5.2 State Machines

```
Receipt:    SESSION → ENTER_DETAILS → REVIEW → COMPLETED | CANCELLED
QC Order:   WAITING_FOR_QC → IN_INSPECTION → PASSED | FAILED | RETEST_REQUIRED | CANCELLED
Pick Order: DRAFT → PLANNED → RESERVED → IN_PROGRESS → COMPLETED | PARTIALLY_PICKED | CANCELLED
Transfer:   DRAFT → SOURCE_VERIFIED → DESTINATION_VERIFIED → RESERVED → READY_TO_CONFIRM → COMPLETED
```

State transition อยู่ใน domain entity method — ไม่ scatter if/else ใน route handler

### 5.3 Reservation Pattern

```
reserve:  available -= qty, reserved += qty
confirm:  reserved -= qty, onHand -= qty  (issue)
release:  reserved -= qty, available += qty
expire:   cron ปล่อย reservation ที่หมดอายุ
```

### 5.4 Idempotency

Mutation ที่สร้าง entity ใหม่ **ต้อง** รับ header `Idempotency-Key` และ persist ใน DB

---

## 6. API Conventions

### 6.1 Route Handler Template

```typescript
// app/api/{resource}/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getActor } from "@/src/infrastructure/auth/actor";
import { createXxx } from "@/src/application/{context}/use-cases/CreateXxx";
import { container } from "@/src/infrastructure/di/container";
import { mapDomainErrorToResponse } from "@/src/infrastructure/http/error-mapper";

export async function POST(request: NextRequest) {
  try {
    const actor = await getActor(request);
    const body = await request.json();
    const idempotencyKey = request.headers.get("Idempotency-Key") ?? undefined;

    const result = await container.unitOfWork.run((uow) =>
      createXxx(uow, { ...body, actor, idempotencyKey })
    );

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return mapDomainErrorToResponse(error);
  }
}
```

### 6.2 Error Response

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Human-readable message",
    "details": {}
  }
}
```

### 6.3 Standard Error Codes

| Code | HTTP | เมื่อไหร่ |
|------|------|----------|
| `MATERIAL_NOT_FOUND` | 404 | Master data ไม่มี |
| `LOCATION_NOT_FOUND` | 404 | QR scan ไม่ match |
| `INSUFFICIENT_STOCK` | 409 | Pick/Transfer สต็อกไม่พอ |
| `FEFO_SEQUENCE_ERROR` | 409 | หยิบ lot ไม่ตามลำดับ FEFO |
| `ZONE_CAPACITY_EXCEEDED` | 409 | Inbound/Transfer เกิน capacity |
| `QC_NOT_PASSED` | 409 | Pick lot ที่ยังไม่ผ่าน QC |
| `INSPECTOR_PERMISSION_REQUIRED` | 403 | RBAC |
| `RECEIPT_IN_PROGRESS` | 409 | มี receiving session ค้าง |
| `OPTIMISTIC_LOCK_FAILURE` | 409 | Concurrent update |

---

## 7. Development Phases

ทำทีละ phase — **อย่า skip** foundation

| Phase | เป้าหมาย | DoD |
|-------|----------|-----|
| **0** | Scaffold + Prisma schema + FefoAllocator + UnitOfWork | tests pass, DB seed ได้ |
| **1** | Inbound/Receiving module | flow scan → confirm → QC order created |
| **2** | Quality Control module | start → results → pass/fail + stock status update |
| **3** | Inventory overview + FEFO picking | pick persist DB, FEFO enforced |
| **4** | Stock transfer | full transfer state machine |
| **5** | Auth/RBAC + Production batch traceability | roles enforced, batch ↔ pick link |
| **6** | Cycle count + E2E Playwright | critical flows covered |

รายละเอียดแต่ละ phase และ copy-paste prompts → `../mini-wms/rm-wms/FULFILLMENT_ARCHITECTURE.md` section 8

---

## 8. Agent Workflow (ทำตามนี้ทุก task)

### ก่อนเขียนโค้ด

1. อ่าน task ที่ user ขอ + phase ที่เกี่ยวข้อง
2. เปิด reference ใน `../mini-wms/rm-wms/` — ดู behavior, edge cases, tests
3. วางแผน layer ที่จะแตะ: domain → application → infrastructure → presentation
4. **Minimize scope** — 1 bounded context ต่อ PR/task

### ขณะ implement

1. เขียน domain + unit test ก่อน
2. เขียน use case + port interface
3. implement repository ใน infrastructure
4. thin route handler + UI ถ้าจำเป็น
5. Match naming/style ของโค้ดที่มีอยู่แล้วใน ffm

### หลัง implement

```bash
npm run lint
npm run typecheck    # เพิ่ม script ถ้ายังไม่มี
npm test             # เพิ่ม vitest ถ้ายังไม่มี
npm run build
```

### ห้ามทำ (unless user asks)

- Commit / push git
- สร้าง markdown ใหม่โดยไม่ถูกขอ
- Import Prisma ใน domain/ หรือ application/
- Duplicate FEFO logic นอก `FefoAllocator`
- Over-engineer (helper 1-2 บรรทัด, abstraction ที่ใช้ครั้งเดียว)
- เปลี่ยน API contract ที่มี consumer แล้วโดยไม่ migrate

---

## 9. Reference Map — rm-wms → ffm

| Concern | rm-wms (reference) | ffm (target) |
|---------|-------------------|--------------|
| FEFO | `lib/wms.ts`, `lib/fefo-eligibility.ts` | `src/domain/inventory/services/FefoAllocator.ts` |
| Inbound | `lib/inbound.ts` | `src/application/inbound/` |
| QC | `lib/quality-control.ts` | `src/application/quality/` |
| Picking | `lib/picking.ts` | `src/application/picking/` |
| Transfer | `lib/stock-transfer.ts` | `src/application/transfer/` |
| Schema | `prisma/schema.prisma` | `prisma/schema.prisma` (adapt, simplify dual model) |
| QR | `lib/qr.ts` | `src/domain/shared/value-objects/QrPayload.ts` |
| Tests | `lib/*.test.ts`, `app/**/*.test.ts` | `tests/domain/`, port แล้ว adapt |

**สิ่งที่ไม่ copy มา:** in-memory state (`lib/store.ts`, `globalThis.__rmWmsPickingState`), fat lib monoliths

---

## 10. Database & Local Dev

```bash
# .env
DATABASE_URL="mysql://root:@localhost:3306/ffm_wms"
AUTH_DISABLED=true

docker compose up -d
npm run db:setup       # generate + migrate + seed + verify
npm run dev
```

- ใช้ `version` field สำหรับ optimistic locking
- Mutation สำคัญทำใน `$transaction` (ReadCommitted)
- Quantity ใช้ `Decimal` ใน Prisma — ห้าม float arithmetic ใน domain

---

## 11. UI Guidelines

- Warehouse ops UI — mobile-friendly (scan flow)
- Sidebar nav ตาม bounded context
- Active receiving session → block navigation (pattern จาก rm-wms `ActiveReceivingGuard`)
- Reuse QR scan component pattern จาก reference

---

## 12. Testing Strategy

```
E2E Playwright     ← critical paths (receiving → QC → pick)
Integration        ← API + MySQL
Domain unit tests  ← FefoAllocator, state machines (no DB)
```

**Rule:** use case ใหม่ต้องมี domain unit test ก่อน integration test

---

## 13. RBAC Roles (Phase 5+)

```
RECEIVER            → inbound mutations
QC_INSPECTOR        → quality-control mutations
WAREHOUSE_OPERATOR  → picking, transfer
SUPERVISOR          → cancel, reopen, approve variance
ADMIN               → all
```

`AUTH_DISABLED=true` ใน dev — ใช้ stub actor

---

## 14. Task Prompt Template

เมื่อ user สั่งงาน ให้ agent ทำตาม template นี้:

```
Context: ffm WMS — read CLAUDE.md and ../mini-wms/rm-wms/FULFILLMENT_ARCHITECTURE.md
Phase: [0-6]
Task: [specific feature]
Reference: ../mini-wms/rm-wms/[relevant files]

Constraints:
- Clean Architecture layers (domain → application → infrastructure → presentation)
- No Prisma in domain/application
- FEFO logic only in FefoAllocator
- Minimize diff scope
- Run lint + typecheck + test + build after changes
- Do NOT commit unless asked
```

---

## 15. Current Status

| Item | Status |
|------|--------|
| Next.js scaffold | ✅ |
| Prisma + MySQL (docker, host port 3307) | ✅ Phase 0 |
| Clean architecture scaffold + DI + UnitOfWork | ✅ Phase 0 |
| `FefoAllocator` / `FefoEligibility` / `WarehouseCalendar` | ✅ Phase 0 |
| Inbound/Receiving ครบ flow + API | ✅ Phase 1 |
| Quality Control domain (aggregate + tests) | ✅ — use cases/API ยังไม่ทำ |
| Picking / Transfer / Production / Cycle count | ❌ Phase 3–6 |
| UI ทุกหน้า | ❌ |
| Domain unit tests | ✅ 61 tests ผ่าน |
| Reference available | ✅ `../mini-wms/rm-wms` |

**แผนงานละเอียด + DoD ทุก phase → `IMPLEMENTATION_PLAN.md`**

**Next action (Phase 2):** QC use cases + `app/api/quality-control/**` (ดู `IMPLEMENTATION_PLAN.md` §4)
