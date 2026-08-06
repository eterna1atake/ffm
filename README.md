# ffm — FEFO Fulfillment Warehouse Management System

ระบบควบคุมคลังวัตถุดิบแบบ **FEFO** (First Expired, First Out) สำหรับโรงงาน  
Rebuild จาก reference `mini-wms/rm-wms` ด้วย **Clean Architecture + SOLID**

```
Purchase Order → Receiving → Quality Control → Released Inventory
  → FEFO Picking → Production Batch → Finished Goods
```

---

## สิ่งที่ต้องมีก่อนเริ่ม

| รายการ | เวอร์ชันที่แนะนำ |
|--------|------------------|
| [Node.js](https://nodejs.org/) | 20 LTS ขึ้นไป |
| [npm](https://www.npmjs.com/) | มากับ Node.js |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | สำหรับ MySQL + phpMyAdmin |

> โปรเจกต์ใช้ MySQL ผ่าน Docker บน port **3307** (เว้น 3306 ไว้ให้ rm-wms reference)

---

## 1. Clone และติดตั้ง

```bash
git clone https://github.com/eterna1atake/ffm ffm
cd ffm
npm install
```

---

## 2. ตั้งค่า Environment

คัดลอกไฟล์ตัวอย่างแล้วแก้ค่าตามต้องการ (ค่า default ใช้ local dev ได้เลย):

```bash
cp .env.example .env
```

ตัวแปรสำคัญ:

| ตัวแปร | ค่า default | ความหมาย |
|--------|-------------|----------|
| `DATABASE_URL` | `postgres://...@db.prisma.io:5432/postgres?sslmode=require` | connection string ของ Prisma (Prisma Postgres) |
| `LEGACY_MYSQL_URL` | `mysql://root:@127.0.0.1:3307/ffm_wms` | MySQL เดิมใน docker — ใช้เฉพาะตอน export ข้อมูลไป migrate |
| `FFM_MYSQL_PORT` | `3307` | port MySQL บนเครื่อง host |
| `FFM_PHPMYADMIN_PORT` | `8081` | port phpMyAdmin |
| `AUTH_DISABLED` | `true` | ปิด auth จริงใน dev — ใช้ stub actor |
| `DEV_ACTOR_ROLE` | `ADMIN` | role ของ actor ใน dev mode |
| `SEED_USER_PASSWORD` | `ffm-dev-password` | รหัสผ่าน user ที่ seed |

---

## 3. Database

ระบบใช้ **Prisma Postgres** (Vercel) เป็น database หลัก — ไม่ต้องสตาร์ท container ใดๆ
ใส่ `DATABASE_URL` จาก dashboard ลงใน `.env` แล้วข้ามไปหัวข้อ 4 ได้เลย

docker-compose ในโปรเจกต์เหลือไว้เพื่อ **อ่านข้อมูล MySQL เดิม** ตอน migrate เท่านั้น:

```bash
docker compose up -d              # ffm-mysql :3307 + ffm-phpmyadmin :8081
npm run db:export-mysql           # dump ทุกตารางเป็น JSON snapshot
npm run db:import-postgres        # โหลด snapshot เข้า DATABASE_URL (Postgres)
npm run db:compare                # เทียบ row count MySQL ↔ Postgres
npm run db:verify                 # ตรวจ invariant ของข้อมูล
```

`db:export-mysql` อ่านจาก `LEGACY_MYSQL_URL` และ generate Prisma client ชั่วคราวเอง
จึงใช้ได้แม้ `schema.prisma` จะเป็น provider `postgresql` แล้ว
snapshot ออกที่ `prisma/snapshots/mysql-snapshot.json` (gitignored)
`db:import-postgres` รับ `--dry-run` และ `--truncate` (ล้างตารางปลายทางก่อนโหลด)

### phpMyAdmin (MySQL เดิมเท่านั้น)

เปิด [http://localhost:8081](http://localhost:8081)

| Field | Value |
|-------|-------|
| Username | `root` |
| Password | *(ว่าง)* |
| Database | `ffm_wms` |

---

## 4. Setup Schema และ Seed ข้อมูล

คำสั่งเดียวจบ — generate client, push schema, seed master data, verify:

```bash
npm run db:setup
```

หรือทำทีละขั้น:

```bash
npm run db:generate   # prisma generate
npm run db:push       # sync schema → Postgres (ไม่มี migration files)
npm run db:seed       # materials, containers, zones, QR labels, users
npm run db:verify     # ตรวจ invariant ของข้อมูล seed
```

Seed สร้าง:

- **5** materials / containers
- **30** zones + QR labels
- **5** user accounts (ดูด้านล่าง)

> `db:seed` เป็น idempotent — รันซ้ำได้ ไม่แตะ inventory balance

---

## 5. รัน Development Server

```bash
npm run dev
```

เปิด [http://localhost:3000](http://localhost:3000)

### หน้าหลักในระบบ

| Path | โมดูล |
|------|-------|
| `/` | Dashboard |
| `/receiving` | Inbound / Receiving |
| `/quality-control` | Quality Control |
| `/containers` | Container overview |
| `/picking` | FEFO Picking |
| `/stock-transfers` | Stock Transfer |
| `/production` | Production Batch |
| `/cycle-count` | Cycle Count |
| `/reports/expiry` | Expiry Report |

---

## 6. Authentication (Dev)

### โหมด Dev (default)

`.env` ตั้ง `AUTH_DISABLED=true` — API ใช้ stub actor โดยอัตโนมัติ ไม่ต้อง login

ปรับ role ได้ด้วย:

```env
DEV_ACTOR_ID="dev-operator"
DEV_ACTOR_ROLE="ADMIN"   # RECEIVER | QC_INSPECTOR | WAREHOUSE_OPERATOR | SUPERVISOR | ADMIN
```

หรือส่ง header ตอนเรียก API:

```
x-ffm-actor-id: warehouse-operator
x-ffm-actor-role: WAREHOUSE_OPERATOR
```

### โหมด Login จริง

ตั้ง `AUTH_DISABLED=false` แล้ว login ผ่าน `POST /api/auth/login`:

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"ffm-dev-password"}'
```

User ที่ seed ไว้ (รหัสผ่าน = `SEED_USER_PASSWORD` หรือ `ffm-dev-password`):

| Username | Role |
|----------|------|
| `receiver` | RECEIVER |
| `qc-inspector` | QC_INSPECTOR |
| `warehouse-operator` | WAREHOUSE_OPERATOR |
| `supervisor` | SUPERVISOR |
| `admin` | ADMIN |

---

## 7. คำสั่ง npm ที่ใช้บ่อย

```bash
# Development
npm run dev              # Next.js dev server (port 3000)
npm run build            # production build
npm run start            # production server

# Quality
npm run lint             # ESLint
npm run typecheck        # TypeScript check
npm test                 # Vitest unit tests
npm run test:watch       # Vitest watch mode

# Database
npm run db:setup         # generate + push + seed + verify
npm run db:push          # sync schema
npm run db:seed          # seed master data
npm run db:verify        # verify DB invariants
npm run db:migrate       # prisma migrate dev (ถ้าใช้ migrations)

# E2E (Playwright)
npm run test:e2e         # build + ทุก E2E project
npm run test:e2e:api     # API flows only (ไม่ต้องมี browser)
npm run test:e2e:ui      # UI operator screens (ต้องมี Chromium)
```

---

## 8. Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 16 App Router, React 19, Tailwind CSS 4 |
| Backend | Route Handlers (`app/api/**`) |
| Database | MySQL 8 via Prisma 6 |
| Test | Vitest (unit), Playwright (E2E) |
| QR Scan | `@zxing/browser` |

---

## 9. โครงสร้างโปรเจกต์

```
ffm/
├── app/                    # Presentation — pages, API routes, UI components
├── src/
│   ├── domain/             # Entities, value objects, domain services (pure TS)
│   ├── application/        # Use cases + port interfaces
│   └── infrastructure/     # Prisma repos, auth, DI, HTTP helpers
├── prisma/
│   ├── schema.prisma       # Database schema
│   └── seed.ts             # Master data seed
├── tests/
│   ├── domain/             # Unit tests (no DB)
│   └── e2e/                # Playwright tests
├── docker-compose.yml      # MySQL + phpMyAdmin
└── .env.example            # Environment template
```

---

## 10. Troubleshooting

### `Can't connect to MySQL server`

```bash
docker compose up -d
docker compose ps          # ต้อง healthy
npm run db:verify          # ทดสอบ connection
```

ตรวจว่า `DATABASE_URL` ชี้ port **3307** ตรงกับ `FFM_MYSQL_PORT`

### Port 3307 ถูกใช้แล้ว

แก้ใน `.env`:

```env
FFM_MYSQL_PORT=3308
DATABASE_URL="mysql://root:@localhost:3308/ffm_wms"
```

แล้ว `docker compose up -d` ใหม่

### Port 8081 (phpMyAdmin) ชน

```env
FFM_PHPMYADMIN_PORT=8082
```

### Schema ไม่ตรง / ต้องการ reset DB

```bash
docker compose down -v     # ⚠ ลบ volume — ข้อมูลหายหมด
docker compose up -d
npm run db:setup
```

### Prisma client ไม่อัปเดตหลังแก้ schema

```bash
npm run db:generate
```

### E2E ล้มเพราะ port ชน

Playwright ใช้ port **3311** (production `next start`) — ตั้ง override ได้:

```bash
E2E_PORT=3312 npm run test:e2e:api
```

---

## 11. เอกสารเพิ่มเติม

| ไฟล์ | เนื้อหา |
|------|---------|
| [CLAUDE.md](./CLAUDE.md) | Architecture rules, domain rules, API conventions |
| [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) | Phase plan, สถานะงาน, Definition of Done |
| [FULFILLMENT_ARCHITECTURE.md](./FULFILLMENT_ARCHITECTURE.md) | Master architecture จาก reference |

Reference implementation: `../mini-wms/rm-wms`

---

## Quick Start (สรุปสั้น)

```bash
git clone <repository-url> ffm && cd ffm
npm install
cp .env.example .env
docker compose up -d
npm run db:setup
npm run dev
# → http://localhost:3000
# → phpMyAdmin http://localhost:8081
```
