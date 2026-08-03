# ffm — Production Implementation Plan

Reverse-engineer จาก `../mini-wms/rm-wms` แล้ว rebuild ด้วย Clean Architecture + SOLID
เอกสารนี้คือ runbook ของงานจริง: อะไรเสร็จแล้ว อะไรเหลือ ทำอย่างไร และ Definition of Done ของแต่ละ phase

- Reference behavior: `../mini-wms/rm-wms/lib/**`, `../mini-wms/rm-wms/app/api/**`
- กฎสถาปัตยกรรม: `CLAUDE.md`
- Stack: Next.js 16 App Router · React 19 · Prisma 6 · MySQL 8 · Vitest · Tailwind 4

---

## 1. หลักการตัดสินใจ (Architecture Decisions)

| # | การตัดสินใจ | เหตุผล | ต่างจาก rm-wms |
|---|-------------|--------|----------------|
| AD-1 | **Inventory model เดียว**: `Lot` (ตัวตน + shelf life + QC verdict) × `LotStockLine` (ยอดต่อ zone) | rm-wms มี `StockUnit` (legacy) กับ `ZoneLotInventory`/`Lot` ซ้อนกัน ทำให้ FEFO ต้อง `UNION ALL` สองแหล่งและ sync กันเอง | ตัด `StockUnit`, `StockTransaction`, `Receipt`/`ReceiptLine` (คู่แฝดของ `InboundReceipt`) ออกทั้งหมด |
| AD-2 | **ปริมาณเป็นจำนวนเต็ม (`Int` units)** ห่อด้วย `Units` value object | นับเป็นกระสอบ/ลัง ไม่มีเศษ — เลขจำนวนเต็มคือการันตีว่าไม่มี float error ในยอดคงเหลือเลย; น้ำหนัก (kg) คำนวณจาก `weightPerPackage` ที่ชั้น presentation | rm-wms ใช้ `Decimal(12,3)` แต่ validate `Number.isInteger` ทุกจุดอยู่แล้ว |
| AD-3 | **FEFO eligible = `READY_PICK` + QC ผ่านเท่านั้น** | ตรงกับ test จริงใน `lib/wms.test.ts` (`RELEASED`/`AVAILABLE` ต้องไม่ eligible) กันของที่ยังไม่ผ่าน QC หลุดไปผลิต | `CLAUDE.md` §5.1 เขียนว่า `{RELEASED, READY_PICK, AVAILABLE}` — **ขัดกับ test ของ reference**; ยึด test เป็นความจริง และเปิดให้ปรับผ่าน `EligibilityPolicy` |
| AD-4 | **Expiry ตัดสินเป็น "วันคลัง"** ผ่าน `WarehouseCalendar` | ของหมดอายุ "วันนี้" ใช้ผลิตไม่ได้แม้ยังเช้า; ต้องเทียบเป็นวันในโซนเวลาคลัง ไม่ใช่ instant | default timezone เปลี่ยนเป็น `Asia/Bangkok` (rm-wms ใช้ `Asia/Dushanbe` ซึ่งดูเป็นค่าติดมา) override ได้ด้วย `WAREHOUSE_TIMEZONE` |
| AD-5 | **Idempotency เป็นตารางกลาง** `IdempotencyRecord(scope, key, requestHash, response)` | replay คืน response เดิม, key เดิม + payload ต่าง → `409 IDEMPOTENCY_CONFLICT`, กันสร้าง entity ซ้ำจากปุ่มกดรัว | rm-wms ใช้ unique column กระจายในแต่ละตาราง ทำให้ replay ตอบไม่เหมือนเดิม |
| AD-6 | **Optimistic locking ทุก aggregate** (`version`) + `UPDATE ... WHERE version = ?` และมี guard เลขคงเหลือใน `WHERE` | 0 affected rows แปลเป็น `OPTIMISTIC_LOCK_FAILURE` หรือ `INSUFFICIENT_STOCK` — ยอดติดลบเกิดไม่ได้ในระดับ SQL | rm-wms มี `version` แต่ใช้ไม่ครบทุกทาง |
| AD-7 | **`UseCaseContext` แทนการส่ง `uow` เดี่ยว** | use case ต้องการ clock/id/config ด้วย แต่ยังต้องห้ามแตะ Prisma; context รวมของที่ inject ได้ทั้งหมดในที่เดียว จึง unit-test ง่าย | ขยายจาก template ใน `CLAUDE.md` §6.1 (route handler ยัง thin เท่าเดิม) |
| AD-8 | **Scan journal เขียนนอก transaction** | scan ที่ผิดต้องถูกบันทึกไว้ — ถ้าอยู่ใน transaction มัน rollback หายพร้อม error | rm-wms เขียน `ScanEvent` ใน transaction เดียวกัน |
| AD-9 | **`activeKey` unique index = "1 receiving session ต่อ 1 คน"** | ให้ DB บังคับ ไม่ใช่โค้ดตรวจแล้วแข่งกัน (`activeKey = userId` ตอน ACTIVE, `NULL` เมื่อปิด) | rm-wms ใช้ Serializable transaction + retry |
| AD-10 | **Ledger append-only** (`InventoryTransaction`) ทุกการเปลี่ยนยอด | traceability lot → batch, ตรวจย้อนหลังได้, ไม่มี UPDATE/DELETE | เหมือน rm-wms แต่บังคับให้ทุก use case ต้องเขียน |

---

## 2. Layer & Dependency Rule

```
app/api/**/route.ts        parse request → เรียก use case → คืน response      (ห้ามมี business logic)
        ↓
src/application/{ctx}/     use-cases/ + ports/                              (ห้าม import Prisma / next)
        ↓
src/domain/{ctx}/          entities, value-objects, services, errors        (pure TypeScript)
        ↑ implements
src/infrastructure/        prisma/, auth/, http/, di/, master-data/
```

บังคับด้วยตัวเอง 3 ข้อ ตรวจได้ด้วย grep ก่อน commit:

```bash
grep -rn "@prisma/client" src/domain src/application   # ต้องว่าง
grep -rn "next/" src/domain src/application            # ต้องว่าง
grep -rn "prisma\." app/api                            # ต้องว่าง
```

---

## 3. สถานะปัจจุบัน

### เสร็จแล้ว — Phase 0 (Foundation) ✅

| ส่วน | ไฟล์ |
|------|------|
| Prisma schema (24 models, canonical) | `prisma/schema.prisma` |
| Seed + verify (5 materials · 5 containers · 30 zones · 30 QR labels · 5 users) | `prisma/seed.ts`, `scripts/verify-database.ts`, `src/infrastructure/master-data/material-master.ts` |
| Error catalog + `DomainError` (HTTP mapping ที่เดียว) | `src/domain/shared/errors/` |
| `Units`, `LocationQr`, `Actor`/RBAC, `WarehouseCalendar` | `src/domain/shared/` |
| **`FefoAllocator` + `FefoEligibility`** (ที่เดียวในระบบ) | `src/domain/inventory/services/` |
| `StockLot`, `ZoneCapacity` | `src/domain/inventory/` |
| Ports: UnitOfWork, StockReader/Writer, Ledger, LocationDirectory, ScanJournal, Idempotency, Audit | `src/application/*/ports/` |
| Prisma repositories + `PrismaUnitOfWorkRunner` (ReadCommitted, `FOR UPDATE`) | `src/infrastructure/prisma/` |
| DI container, auth actor stub, HTTP error mapper, zod request helper | `src/infrastructure/di|auth|http/` |
| Docker MySQL 8 (host port **3307** เพราะ 3306 เป็นของ rm-wms) | `docker-compose.yml`, `.env.example` |
| Domain unit tests **61 tests ผ่านทั้งหมด** | `tests/domain/` |

### เสร็จแล้ว — Phase 1 (Inbound/Receiving) ✅

State machine `ENTER_DETAILS ⇄ REVIEW → COMPLETED | CANCELLED` ครบ พร้อม capacity hold, idempotency, ledger, และสร้าง QC order อัตโนมัติ

| API | ทำอะไร |
|-----|--------|
| `POST /api/qr/resolve` | อ่าน label → zone + capacity + lots (read-only) |
| `POST /api/inbound/scan-location` | scan รับของ (journal ทุกครั้ง รวม scan ที่ผิด) |
| `POST /api/inbound/receipts` | เปิด session + จอง capacity (re-entrant) |
| `GET /api/inbound/receipts` | ประวัติใบรับ |
| `GET /api/inbound/receipts/active` | guard "มีใบค้าง" |
| `GET|PATCH /api/inbound/receipts/[receiptId]` | อ่าน / บันทึกรายละเอียด (วัด capacity ใหม่ทุกครั้ง) |
| `POST .../step` | ย้อน step |
| `POST .../validate` | validate ครบชุด → REVIEW |
| `POST .../confirm` | commit: lot + balance + ledger + receipt + ปิด session + สร้าง QC order |
| `POST .../cancel` | ยกเลิก → CANCELLED receipt + คืน hold |

ตรวจจริงกับ MySQL แล้ว (สคริปต์ curl end-to-end):
scan → session → validate ล้มเมื่อข้อมูลไม่ครบ (400) → capacity เกิน (409) → REVIEW → confirm (201)
→ replay key เดิมได้ response เดิม → key เดิม payload ต่าง = 409 → ยกเลิกซ้ำ = 409 → role ผิด = 403
→ lot เดิม expiry ต่าง = 400 → lot เดิม expiry เดิม รวมยอดสำเร็จ + ล็อกกลับเป็น `PENDING_QC`

### ยังไม่ทำ

Phase 2 (QC use cases/API/UI), 3 (Inventory + FEFO picking), 4 (Transfer), 5 (Auth.js + Production batch), 6 (Cycle count + E2E), UI ทั้งหมด

---

## 4. Phase 2 — Quality Control

**มีแล้ว:** `QualityOrder` aggregate (state machine ครบ + 16 unit tests), `InspectionResult` validation, `PrismaQualityRepository`, `CreateQualityOrderForLot`, default inspection template 6 ข้อ

**ต้องทำ**

| งาน | ไฟล์ |
|-----|------|
| Use cases | `src/application/quality/use-cases/`: `ListQualityOrders`, `GetQualityOrderDetail`, `AssignQualityOrder`, `StartInspection`, `SaveInspectionResults`, `ValidateQualityOrder`, `PassQualityOrder`, `PartialPassQualityOrder`, `FailQualityOrder`, `RequestRetest`, `CancelQualityOrder`, `ReopenQualityOrder`, `ScanQualityLocation` |
| Return/removal | `src/domain/quality/entities/ReturnPreparation.ts` + use cases `UpdateReturn`, `MarkReturnReady`, `ConfirmReturned` |
| API | `app/api/quality-control/**` ตาม route ของ rm-wms |

**กฎที่ต้องรักษา (จาก `lib/quality-control.ts`)**

1. `pass` ต้องเปลี่ยน `Lot.status → READY_PICK` + `qcStatus → PASSED` **ใน transaction เดียว** กับการปิด QC order
2. lot หมดอายุ pass ไม่ได้ → `EXPIRED_LOT_CANNOT_PASS`
3. lot ที่มี `reservedUnits > 0` เปลี่ยน QC status ไม่ได้ → `ACTIVE_PICK_RESERVATION_CONFLICT`
4. `fail` ที่มี rejected > 0 ต้องสร้าง `ReturnPreparation` (`RETURN_PENDING`) อัตโนมัติ
5. `partial-pass`: ยอดที่ reject ตัดออกจาก balance + เขียน ledger `QC_REJECT`
6. `reopen` เฉพาะ SUPERVISOR และต้อง reset lot กลับ `PENDING_QC`
7. ทุก transition เขียน `AuditLog` พร้อม `statusBefore`/`statusAfter`

**DoD**
- [ ] `receiving → confirm → QC pass → lot READY_PICK` ผ่านจริงบน MySQL
- [ ] QC fail สร้าง return preparation
- [ ] optimistic lock: save ด้วย `version` เก่า → 409
- [ ] domain test ครบทุก transition (มีแล้ว) + integration test ต่อ DB

---

## 5. Phase 3 — Inventory Overview + FEFO Picking

**มีแล้ว:** `FefoAllocator` (พร้อม 14 tests), `PrismaStockReader` (raw SQL + `FOR UPDATE` + fold transfer hold), `PrismaStockWriter` (reserve/release/issue พร้อม guard)

**ต้องทำ**

| งาน | ไฟล์ |
|-----|------|
| Domain | `src/domain/picking/entities/PickOrder.ts` (state machine + allocation lines), `errors/` |
| Ports | `src/application/picking/ports/IPickRepository.ts` |
| Use cases | `CreatePickOrder`, `AllocatePickOrder`, `ReservePickOrder`, `StartPickExecution`, `VerifyPickLocation`, `VerifyPickLot`, `ConfirmPickAllocation`, `CancelPickOrder`, `RecalculatePickPlan`, `ListPickMaterials` |
| Infra | `src/infrastructure/prisma/repositories/PrismaPickRepository.ts` |
| API | `app/api/picks/**`, `app/api/containers/overview`, `app/api/containers/[containerId]/inventory` |

**กฎที่ต้องรักษา (จาก `lib/picking.ts`)**

```
DRAFT → PLANNED → RESERVED → IN_PROGRESS → COMPLETED | PARTIALLY_PICKED | CANCELLED | EXCEPTION
```

1. `reserve` ต้อง re-run FEFO แล้วเทียบกับแผนเดิม — ไม่ตรง → `FEFO_PLAN_STALE` (ไม่จองมั่ว)
2. verify/confirm ต้องทำตามลำดับ allocation — ข้ามลำดับ → `FEFO_SEQUENCE_ERROR`
3. verify lot ต้องผ่าน verify location ก่อน → `ZONE_VERIFICATION_REQUIRED`
4. confirm ต้องมี `Idempotency-Key`; `actual > planned` → `OVER_PICK`; `actual < planned` ต้องมีเหตุผล → `SHORT_PICK_REASON_REQUIRED`
5. lot หมดอายุระหว่างหยิบ → release reservation + คำนวณแผนใหม่ + `LOT_EXPIRED`
6. `issue` เขียน ledger `ISSUE` ทุกครั้ง (`reserved -= q, onHand -= q`)
7. **ห้ามเขียน FEFO logic ใหม่** — เรียก `container.fefo` เท่านั้น

**DoD**
- [ ] สร้าง pick → restart server → pick ยังอยู่ (ไม่มี in-memory state)
- [ ] FEFO sequence บังคับตอน verify/confirm
- [ ] 2 pick แข่งจอง lot เดียวกัน → หนึ่งได้ หนึ่งได้ 409 (ไม่มียอดติดลบ)
- [ ] `Idempotency-Key` ที่ `POST /api/picks` ใช้ได้

---

## 6. Phase 4 — Stock Transfer

```
DRAFT → SOURCE_VERIFIED → DESTINATION_VERIFIED → RESERVED → READY_TO_CONFIRM → COMPLETED
                                                        └→ RESERVATION_EXPIRED | CANCELLED
```

| งาน | ไฟล์ |
|-----|------|
| Domain | `src/domain/transfer/entities/StockTransfer.ts` |
| Use cases | `CreateTransfer`, `ScanSource`, `SelectLot`, `ScanDestination`, `ReserveTransfer`, `VerifyLot`, `ConfirmTransfer`, `CancelTransfer` |
| Infra | `PrismaTransferRepository` |
| API | `app/api/stock-transfers/**` |

- จอง 2 ฝั่ง: `SOURCE_QUANTITY` (ยอดต้นทาง) + `DESTINATION_CAPACITY` (ที่ปลายทาง) — unique `(transferId, type)`
- confirm = `issue` ต้นทาง + `receive` ปลายทาง + ledger `TRANSFER` **ใน transaction เดียว**
- reservation หมดอายุ → cron ปล่อย, status → `RESERVATION_EXPIRED`
- **DoD:** transfer ครบ state machine, capacity ปลายทางเกิน → 409, ยอดรวมคลังคงที่ก่อน/หลัง

---

## 7. Phase 5 — Auth/RBAC + Production Batch

**Auth**: แทน body ของ `getActor` ด้วย Auth.js (NextAuth v5) — `src/infrastructure/auth/`
`AUTH_DISABLED=true` ต้องยังใช้ได้ใน dev, `requireRole` มีอยู่แล้วทั้งระบบ

**Production batch** (schema migration ใหม่)

```prisma
model ProductionBatch { id, batchNumber @unique, productSku, plannedUnits, status, scheduledAt, startedAt, completedAt }
model BatchBomLine    { id, batchId, materialId, requiredUnits }
model MaterialIssue   { id, batchId, pickOrderId @unique, materialId, issuedUnits, issuedAt, issuedBy }
```

Use cases: `CreateProductionBatch`, `ExplodeBomAndCreatePicks`, `ConfirmBatchMaterialIssue`
API: `POST|GET /api/production/batches`, `POST /api/production/batches/[batchId]/issue-materials`
**DoD:** query traceability `lot → pick → batch → finished goods` ได้, pick complete อัปเดต `MaterialIssue` อัตโนมัติ

---

## 8. Phase 6 — Cycle Count, Expiry Automation, E2E

| งาน | รายละเอียด |
|-----|-----------|
| Cycle count | `CountPlan → CountTask → CountLine → Variance → ADJUSTMENT` ; block zone ระหว่างนับ (`Zone.isBlocked`) ; variance เกิน threshold ต้อง SUPERVISOR อนุมัติ ; post แล้วเขียน ledger `ADJUSTMENT` |
| Expiry cron | `app/api/cron/reconcile-expiry/route.ts` (ป้องกันด้วย `CRON_SECRET`) — lot หมดอายุ → `EXPIRED`, ปล่อย reservation ที่หมดอายุ, alert dashboard |
| E2E | Playwright `tests/e2e/warehouse-flows.spec.ts`: receiving → QC pass → pick → complete, transfer, negative cases (FEFO ผิดลำดับ, stock ไม่พอ) |
| CI | GitHub Actions + MySQL service container, `npm run db:setup && npm run lint && npm run typecheck && npm test` |

---

## 9. UI (ทำขนานไปกับ Phase 2–4)

Mobile-first เพราะใช้บนมือถือ/สแกนเนอร์หน้าคลัง

| Page | Phase | หมายเหตุ |
|------|-------|----------|
| `/receiving` | 1 | scan → details → review → success ; guard "มีใบค้าง" |
| `/quality-control` | 2 | list + detail + result form + pass/fail/retest |
| `/containers` | 3 | overview + filter expiry/QC status |
| `/picking` | 3 | scan-verify flow ทีละ allocation ตามลำดับ FEFO |
| `/stock-transfers` | 4 | source → lot → destination → confirm |
| `/production`, `/cycle-count`, `/reports/traceability` | 5–6 | |

Component ที่ต้องมี: `QrScanner` (`@zxing/browser` + กรอกมือ fallback), `ActiveReceivingGuard`, `WarehouseSidebar`, `ExpiryBadge`

---

## 10. Definition of Done ต่อ 1 task

```bash
npm run lint
npm run typecheck        # รัน next typegen ให้เองสำหรับ RouteContext
npm test
npm run build
npm run db:verify        # ถ้าแตะ schema/seed
```

- [ ] domain unit test เขียน**ก่อน** use case
- [ ] error ใหม่เพิ่มใน `ERROR_CATALOG` (ที่เดียว)
- [ ] mutation ที่สร้าง entity รับ `Idempotency-Key`
- [ ] เปลี่ยนยอด = เขียน ledger + audit ใน transaction เดียวกัน
- [ ] `grep` 3 บรรทัดใน §2 ต้องว่าง
- [ ] 1 bounded context ต่อ 1 PR

---

## 11. Local Dev

```bash
docker compose up -d          # MySQL 8 บน host port 3307
cp .env.example .env
npm run db:setup              # generate + push + seed + verify
npm run dev
```

Actor ตอน `AUTH_DISABLED=true`: ส่ง header `x-ffm-actor-id` / `x-ffm-actor-role`
(`RECEIVER` | `QC_INSPECTOR` | `WAREHOUSE_OPERATOR` | `SUPERVISOR` | `ADMIN`)

```bash
curl -X POST localhost:3000/api/inbound/receipts \
  -H 'Content-Type: application/json' -H 'x-ffm-actor-role: RECEIVER' \
  -d '{"qrValue":"WMS|V1|LOCATION|COCOA-POWDER|CNT-01|ZA"}'
```

QR ที่ seed ไว้: `WMS|V1|LOCATION|<sku>|<CNT-0x>|Z<A-F>`
`COCOA-POWDER/CNT-01` · `WHOLE-MILK-POWDER/CNT-02` · `VEGETABLE-FAT/CNT-03` · `REFINED-SUGAR/CNT-04` · `ICE-CREAM-STABILIZER/CNT-05`

---

## 12. ลำดับความสำคัญ

| Priority | งาน | เหตุผล |
|----------|-----|--------|
| P0 | Phase 2 QC use cases + API | ไม่มี QC pass = ไม่มีของให้หยิบ ทั้งระบบตันที่นี่ |
| P0 | Phase 3 picking persist + FEFO enforcement | จุดอ่อนหลักของ rm-wms (in-memory state) |
| P1 | UI receiving + QC + picking | ให้หน้าคลังใช้งานได้จริง |
| P1 | Auth.js + RBAC จริง | ข้อกำหนด production |
| P2 | Transfer, production batch traceability | |
| P3 | Cycle count, expiry cron, Playwright + CI | |
