import { Prisma } from "@prisma/client";
import type {
  IQualityRepository,
  QualityListItem,
  QualityListQuery,
  QualityListView,
  QualityOrderView,
  QualityTemplate,
} from "../../../application/quality/ports/IQualityRepository";
import { QualityOrder } from "../../../domain/quality/entities/QualityOrder";
import { ReturnPreparation } from "../../../domain/quality/entities/ReturnPreparation";
import type {
  InspectionResultInput,
  InspectionTestDefinition,
} from "../../../domain/quality/value-objects/InspectionResult";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { DEFAULT_INSPECTION_TESTS } from "../../quality/default-inspection-tests";

type Tx = Prisma.TransactionClient;

const templateInclude = { testDefinitions: { orderBy: { displayOrder: "asc" } } } as const;

const listInclude = {
  material: true,
  lot: { include: { stockLines: { include: { zone: { include: { container: true } } } } } },
  returnPreparation: { select: { status: true } },
} as const;

type TemplateRow = Prisma.InspectionTemplateGetPayload<{ include: typeof templateInclude }>;
type OrderRow = Prisma.QualityOrderGetPayload<Prisma.QualityOrderDefaultArgs>;
type ListRow = Prisma.QualityOrderGetPayload<{ include: typeof listInclude }>;
type ReturnRow = Prisma.ReturnPreparationGetPayload<Prisma.ReturnPreparationDefaultArgs>;

const decimal = (value: Prisma.Decimal | null) => (value === null ? null : Number(value));

function toTemplate(row: TemplateRow): QualityTemplate {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    version: row.version,
    tests: row.testDefinitions.map(
        (test): InspectionTestDefinition => ({
          id: test.id,
          code: test.code,
          name: test.name,
          resultType: test.resultType,
          isRequired: test.isRequired,
          unit: test.unit,
          minimumValue: decimal(test.minimumValue),
          maximumValue: decimal(test.maximumValue),
          allowedValues: Array.isArray(test.allowedValuesJson) ? (test.allowedValuesJson as string[]) : [],
          failureBlocksPass: test.failureBlocksPass,
          displayOrder: test.displayOrder,
        }),
      ),
  };
}

function toQualityOrder(row: OrderRow) {
  return QualityOrder.rehydrate({
    id: row.id,
    qcNumber: row.qcNumber,
    materialId: row.materialId,
    lotId: row.lotId,
    supplierId: row.supplierId,
    inspectionTemplateId: row.inspectionTemplateId,
    inspectionTemplateVersion: row.inspectionTemplateVersion,
    status: row.status,
    priority: row.priority,
    assignedTo: row.assignedTo,
    confirmedLotNumber: row.confirmedLotNumber,
    inspectedUnits: row.inspectedUnits,
    passedUnits: row.passedUnits,
    rejectedUnits: row.rejectedUnits,
    finalResult: row.finalResult,
    failureCategory: row.failureCategory,
    failureReason: row.failureReason,
    resultNote: row.resultNote,
    retestReason: row.retestReason,
    retestDueAt: row.retestDueAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    cancelledAt: row.cancelledAt,
    cancelledBy: row.cancelledBy,
    cancelledReason: row.cancelledReason,
    inspectedBy: row.inspectedBy,
    version: row.version,
  });
}

function toReturnPreparation(row: ReturnRow) {
  return ReturnPreparation.rehydrate({
    id: row.id,
    returnNumber: row.returnNumber,
    qualityOrderId: row.qualityOrderId,
    supplierId: row.supplierId,
    materialId: row.materialId,
    lotId: row.lotId,
    quantityUnits: row.quantityUnits,
    unit: row.unit,
    status: row.status,
    failureCategory: row.failureCategory,
    failureReason: row.failureReason,
    returnZoneId: row.returnZoneId,
    packageCount: row.packageCount,
    packagingNote: row.packagingNote,
    returnNote: row.returnNote,
    supplierReference: row.supplierReference,
    pickupDate: row.pickupDate,
    preparedBy: row.preparedBy,
    preparedAt: row.preparedAt,
    returnedBy: row.returnedBy,
    returnedAt: row.returnedAt,
  });
}

function toListItem(row: ListRow): QualityListItem {
  const primary = [...row.lot.stockLines].sort((a, b) => b.quantityUnits - a.quantityUnits)[0];
  return {
    id: row.id,
    qcNumber: row.qcNumber,
    status: row.status,
    priority: row.priority,
    assignedTo: row.assignedTo,
    materialSku: row.material.sku,
    materialName: row.material.name,
    displayUnit: row.material.displayUnit,
    lotNumber: row.lot.lotNumber,
    expiryAt: row.lot.expiryAt,
    receivedAt: row.lot.receivedAt,
    onHandUnits: row.lot.stockLines.reduce((sum, line) => sum + line.quantityUnits, 0),
    containerCode: primary?.zone.container.code ?? null,
    zoneNumber: primary?.zone.number ?? null,
    lotStatus: row.lot.status,
    finalResult: row.finalResult,
    completedAt: row.completedAt,
    updatedAt: row.updatedAt,
    returnStatus: row.returnPreparation?.status ?? null,
  };
}

function whereForView(view: QualityListView): Prisma.QualityOrderWhereInput {
  if (view === "PENDING") return { status: { in: ["WAITING_FOR_QC", "IN_INSPECTION", "RETEST_REQUIRED"] } };
  if (view === "PASSED") return { status: { in: ["PASSED", "PARTIALLY_PASSED"] } };
  if (view === "REJECTED") return { status: "FAILED" };
  if (view === "EXPIRED") return { OR: [{ lot: { expiryAt: { lt: new Date() } } }, { lot: { status: "EXPIRED" } }] };
  return {};
}

export class PrismaQualityRepository implements IQualityRepository {
  constructor(private readonly tx: Tx) {}

  async ensureTemplateForMaterial(materialId: string): Promise<QualityTemplate> {
    const now = new Date();
    const active = await this.tx.inspectionTemplate.findFirst({
      where: {
        materialId,
        isActive: true,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      include: templateInclude,
      orderBy: { version: "desc" },
    });
    if (active?.testDefinitions.length) return toTemplate(active);

    const material = await this.tx.material.findUnique({ where: { id: materialId } });
    if (!material) throw new DomainError("MATERIAL_NOT_FOUND", undefined, { materialId });

    const code = `QC-${material.sku}`;
    const template =
      active ??
      (await this.tx.inspectionTemplate.upsert({
        where: { code_version: { code, version: 1 } },
        update: { isActive: true, effectiveTo: null },
        create: { code, name: `${material.name} Receiving Inspection`, materialId, version: 1, isActive: true },
        include: templateInclude,
      }));

    await this.tx.inspectionTestDefinition.createMany({
      skipDuplicates: true,
      data: DEFAULT_INSPECTION_TESTS.map((test, index) => ({
        inspectionTemplateId: template.id,
        code: test.code,
        name: test.name,
        description: test.description,
        resultType: test.resultType,
        isRequired: test.isRequired,
        unit: test.unit ?? null,
        minimumValue: test.minimumValue ?? null,
        maximumValue: test.maximumValue ?? null,
        allowedValuesJson: test.allowedValues ?? undefined,
        failureBlocksPass: test.failureBlocksPass,
        displayOrder: index + 1,
      })),
    });

    const hydrated = await this.tx.inspectionTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: templateInclude,
    });
    return toTemplate(hydrated);
  }

  async create(
    order: QualityOrder,
    input: {
      idempotencyKey: string;
      createdBy: string;
      receiptId?: string | null;
      receiptNumber?: string | null;
      receiptLineId?: string | null;
    },
  ) {
    const props = order.snapshot();
    // ON CONFLICT DO NOTHING: the caller keeps using this transaction afterwards,
    // and on Postgres a raised unique violation would abort it (25P02).
    await this.tx.qualityOrder.createMany({
      data: [
        {
          id: props.id,
          qcNumber: props.qcNumber,
          receiptId: input.receiptId ?? null,
          receiptNumber: input.receiptNumber ?? null,
          receiptLineId: input.receiptLineId ?? null,
          supplierId: props.supplierId,
          materialId: props.materialId,
          lotId: props.lotId,
          inspectionTemplateId: props.inspectionTemplateId,
          inspectionTemplateVersion: props.inspectionTemplateVersion,
          status: props.status,
          priority: props.priority,
          createdBy: input.createdBy,
          idempotencyKey: input.idempotencyKey,
          version: props.version,
        },
      ],
      // Concurrent receipt confirmation for the same lot — the existing order wins.
      skipDuplicates: true,
    });
  }

  async findByIdempotencyKey(key: string) {
    const row = await this.tx.qualityOrder.findUnique({ where: { idempotencyKey: key } });
    return row ? toQualityOrder(row) : null;
  }

  async findById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) await this.lock(id);
    const row = await this.tx.qualityOrder.findUnique({ where: { id } });
    return row ? toQualityOrder(row) : null;
  }

  async findViewById(id: string, options?: { lock?: boolean }): Promise<QualityOrderView | null> {
    if (options?.lock) await this.lock(id);
    const row = await this.tx.qualityOrder.findUnique({
      where: { id },
      include: {
        material: true,
        inspectionTemplate: { include: templateInclude },
        testResults: true,
        returnPreparation: true,
        lot: { include: { stockLines: { include: { zone: { include: { container: true } } } } } },
        _count: { select: { attachments: true } },
      },
    });
    if (!row) return null;

    if (options?.lock && row.lot.stockLines.length) {
      // Lock every balance line of the lot: a QC verdict rewrites all of them.
      await this.tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "LotStockLine"
        WHERE "id" IN (${Prisma.join(row.lot.stockLines.map((line) => line.id))})
        ORDER BY "id" FOR UPDATE
      `);
    }

    return {
      order: toQualityOrder(row).snapshot(),
      template: toTemplate(row.inspectionTemplate),
      results: row.testResults.map((result) => ({
        id: result.id,
        testDefinitionId: result.testDefinitionId,
        resultStatus: result.resultStatus,
        booleanValue: result.booleanValue,
        numericValue: decimal(result.numericValue),
        textValue: result.textValue,
        choiceValue: result.choiceValue,
        note: result.note,
        testedBy: result.testedBy,
        testedAt: result.testedAt,
      })),
      attachmentCount: row._count.attachments,
      material: {
        id: row.material.id,
        sku: row.material.sku,
        name: row.material.name,
        displayUnit: row.material.displayUnit,
      },
      lot: {
        id: row.lot.id,
        lotNumber: row.lot.lotNumber,
        expiryAt: row.lot.expiryAt,
        receivedAt: row.lot.receivedAt,
        status: row.lot.status,
        qcStatus: row.lot.qcStatus,
        onHandUnits: row.lot.stockLines.reduce((sum, line) => sum + line.quantityUnits, 0),
        reservedUnits: row.lot.stockLines.reduce((sum, line) => sum + line.reservedUnits, 0),
        version: row.lot.version,
        stockLines: row.lot.stockLines.map((line) => ({
          stockLineId: line.id,
          zoneId: line.zoneId,
          zoneNumber: line.zone.number,
          qrZoneCode: line.zone.qrZoneCode,
          containerId: line.zone.containerId,
          containerCode: line.zone.container.code,
          quantityUnits: line.quantityUnits,
          reservedUnits: line.reservedUnits,
          version: line.version,
        })),
      },
      returnPreparation: row.returnPreparation ? toReturnPreparation(row.returnPreparation).snapshot() : null,
      receipt: { id: row.receiptId, receiptNumber: row.receiptNumber },
    };
  }

  async list(query: QualityListQuery) {
    const view = query.view ?? "ALL";
    const filters: Prisma.QualityOrderWhereInput[] = [whereForView(view)];

    if (query.containerCode) {
      filters.push({ lot: { stockLines: { some: { zone: { container: { code: query.containerCode } } } } } });
    }
    if (query.zoneNumber !== undefined) {
      filters.push({ lot: { stockLines: { some: { zone: { number: query.zoneNumber } } } } });
    }
    if (query.search) {
      const search = query.search;
      filters.push({
        OR: [
          { qcNumber: { contains: search } },
          { receiptNumber: { contains: search } },
          { supplierId: { contains: search } },
          { lot: { lotNumber: { contains: search } } },
          { material: { OR: [{ sku: { contains: search } }, { name: { contains: search } }] } },
        ],
      });
    }

    const rows = await this.tx.qualityOrder.findMany({
      where: { AND: filters },
      include: listInclude,
      orderBy:
        view === "PASSED" || view === "REJECTED"
          ? [{ completedAt: "desc" }, { updatedAt: "desc" }]
          : view === "EXPIRED"
            ? [{ lot: { expiryAt: "desc" } }]
            : [{ lot: { expiryAt: "asc" } }, { createdAt: "asc" }],
      take: query.limit ?? 200,
    });
    return rows.map(toListItem);
  }

  async listByZone(zoneId: string) {
    const rows = await this.tx.qualityOrder.findMany({
      where: {
        status: { not: "CANCELLED" },
        lot: { stockLines: { some: { zoneId, quantityUnits: { gt: 0 } } } },
      },
      include: listInclude,
      orderBy: [{ lot: { expiryAt: "asc" } }, { createdAt: "asc" }],
    });
    return rows.map(toListItem);
  }

  async save(order: QualityOrder, expectedVersion: number) {
    const props = order.snapshot();
    const affected = await this.tx.qualityOrder.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        status: props.status,
        priority: props.priority,
        assignedTo: props.assignedTo,
        confirmedLotNumber: props.confirmedLotNumber,
        inspectedUnits: props.inspectedUnits,
        passedUnits: props.passedUnits,
        rejectedUnits: props.rejectedUnits,
        finalResult: props.finalResult,
        failureCategory: props.failureCategory,
        failureReason: props.failureReason,
        resultNote: props.resultNote,
        retestReason: props.retestReason,
        retestDueAt: props.retestDueAt,
        startedAt: props.startedAt,
        completedAt: props.completedAt,
        cancelledAt: props.cancelledAt,
        cancelledBy: props.cancelledBy,
        cancelledReason: props.cancelledReason,
        inspectedBy: props.inspectedBy,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
        qualityOrderId: props.id,
        expected: expectedVersion,
      });
    }
  }

  async upsertResults(input: {
    qualityOrderId: string;
    results: InspectionResultInput[];
    testedBy: string;
    testedAt: Date;
  }) {
    for (const result of input.results) {
      const values = {
        resultStatus: result.resultStatus,
        booleanValue: result.booleanValue ?? null,
        numericValue: result.numericValue ?? null,
        textValue: result.textValue?.trim() || null,
        choiceValue: result.choiceValue?.trim() || null,
        note: result.note?.trim() || null,
        testedBy: input.testedBy,
        testedAt: input.testedAt,
      };
      await this.tx.qualityTestResult.upsert({
        where: {
          qualityOrderId_testDefinitionId: {
            qualityOrderId: input.qualityOrderId,
            testDefinitionId: result.testDefinitionId,
          },
        },
        update: values,
        create: { qualityOrderId: input.qualityOrderId, testDefinitionId: result.testDefinitionId, ...values },
      });
    }
  }

  async addAttachments(input: {
    qualityOrderId: string;
    uploadedBy: string;
    files: { fileName: string; fileType: string; fileSize: number; storageKey: string; testResultId?: string | null }[];
  }) {
    await this.tx.qualityAttachment.createMany({
      data: input.files.map((file) => ({
        qualityOrderId: input.qualityOrderId,
        testResultId: file.testResultId ?? null,
        fileName: file.fileName,
        fileType: file.fileType,
        fileSize: Math.max(0, Math.trunc(file.fileSize)),
        storageKey: file.storageKey,
        uploadedBy: input.uploadedBy,
      })),
    });
  }

  async createReturn(preparation: ReturnPreparation, input: { idempotencyKey: string }) {
    const props = preparation.snapshot();
    await this.tx.returnPreparation.createMany({
      data: [
        {
          id: props.id,
          returnNumber: props.returnNumber,
          qualityOrderId: props.qualityOrderId,
          supplierId: props.supplierId,
          materialId: props.materialId,
          lotId: props.lotId,
          quantityUnits: props.quantityUnits,
          unit: props.unit,
          status: props.status,
          failureCategory: props.failureCategory,
          failureReason: props.failureReason,
          idempotencyKey: input.idempotencyKey,
        },
      ],
      // A return already staged for this QC order wins; the caller reads it back.
      skipDuplicates: true,
    });
  }

  async findReturnById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT "id" FROM "ReturnPreparation" WHERE "id" = ${id} FOR UPDATE`;
    }
    const row = await this.tx.returnPreparation.findUnique({ where: { id } });
    return row ? toReturnPreparation(row) : null;
  }

  async findReturnByQualityOrderId(qualityOrderId: string) {
    const row = await this.tx.returnPreparation.findUnique({ where: { qualityOrderId } });
    return row ? toReturnPreparation(row) : null;
  }

  async saveReturn(preparation: ReturnPreparation) {
    const props = preparation.snapshot();
    await this.tx.returnPreparation.update({
      where: { id: props.id },
      data: {
        status: props.status,
        returnZoneId: props.returnZoneId,
        packageCount: props.packageCount,
        packagingNote: props.packagingNote,
        returnNote: props.returnNote,
        supplierReference: props.supplierReference,
        pickupDate: props.pickupDate,
        preparedBy: props.preparedBy,
        preparedAt: props.preparedAt,
        returnedBy: props.returnedBy,
        returnedAt: props.returnedAt,
      },
    });
  }

  async listReturns(query?: { search?: string; status?: string; limit?: number }) {
    const rows = await this.tx.returnPreparation.findMany({
      where: {
        ...(query?.status ? { status: query.status as ReturnRow["status"] } : {}),
        ...(query?.search
          ? {
              OR: [
                { returnNumber: { contains: query.search } },
                { supplierId: { contains: query.search } },
                { failureCategory: { contains: query.search } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: query?.limit ?? 100,
    });
    return rows.map((row) => toReturnPreparation(row).snapshot());
  }

  async auditTrail(input: { entity: string; entityId: string }) {
    const rows = await this.tx.auditLog.findMany({
      where: { entity: input.entity, entityId: input.entityId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => ({
      action: row.action,
      actorId: row.actorId,
      actorRole: row.actorRole,
      details: row.details,
      createdAt: row.createdAt,
    }));
  }

  private lock(id: string) {
    return this.tx.$queryRaw`SELECT "id" FROM "QualityOrder" WHERE "id" = ${id} FOR UPDATE`;
  }
}
