import { describe, expect, it } from "vitest";
import { CountPlan } from "@/src/domain/counting/entities/CountPlan";

const NOW = new Date("2026-08-03T06:00:00Z");

function plan(varianceThresholdUnits = 2) {
  return CountPlan.create({
    id: "plan-1",
    planNumber: "CNT-20260803-AAA111",
    name: "Weekly sugar count",
    scheduledAt: NOW,
    varianceThresholdUnits,
    createdBy: "supervisor",
    tasks: [
      { id: "task-a", zoneId: "zone-cnt-04-a", qrZoneCode: "ZA", containerCode: "CNT-04" },
      { id: "task-b", zoneId: "zone-cnt-04-b", qrZoneCode: "ZB", containerCode: "CNT-04" },
    ],
  });
}

function started(threshold = 2) {
  const target = plan(threshold);
  target.startTask({
    taskId: "task-a",
    lines: [
      { id: "line-a1", lotId: "lot-1", lotNumber: "SG-A", stockLineId: "sl-1", systemUnits: 10 },
      { id: "line-a2", lotId: "lot-2", lotNumber: "SG-B", stockLineId: "sl-2", systemUnits: 5 },
    ],
  });
  target.startTask({
    taskId: "task-b",
    lines: [{ id: "line-b1", lotId: "lot-3", lotNumber: "SG-C", stockLineId: "sl-3", systemUnits: 8 }],
  });
  return target;
}

describe("CountPlan", () => {
  it("needs a name and at least one zone", () => {
    expect(() =>
      CountPlan.create({
        id: "p",
        planNumber: "CNT-1",
        name: "x",
        scheduledAt: NOW,
        createdBy: "s",
        tasks: [],
      }),
    ).toThrowError(/at least one zone/);
  });

  it("computes the variance per line", () => {
    const target = started();
    target.recordCount({
      taskId: "task-a",
      counts: [
        { lotId: "lot-1", countedUnits: 9 },
        { lotId: "lot-2", countedUnits: 5 },
      ],
      actorId: "operator",
      now: NOW,
    });
    const task = target.tasks.find((item) => item.id === "task-a")!;
    expect(task.lines.map((line) => line.varianceUnits)).toEqual([-1, 0]);
    expect(task.status).toBe("COUNTED");
    expect(target.status).toBe("IN_PROGRESS");
  });

  it("requires every lot in the zone to be counted", () => {
    const target = started();
    expect(() =>
      target.recordCount({
        taskId: "task-a",
        counts: [{ lotId: "lot-1", countedUnits: 10 }],
        actorId: "operator",
        now: NOW,
      }),
    ).toThrowError(/Every lot in the zone must be counted/);
  });

  it("rejects a count for a lot outside the zone", () => {
    const target = started();
    expect(() =>
      target.recordCount({
        taskId: "task-a",
        counts: [{ lotId: "lot-99", countedUnits: 1 }],
        actorId: "operator",
        now: NOW,
      }),
    ).toThrowError(/not part of this zone count/);
  });

  it("moves to REVIEW once every zone is counted", () => {
    const target = started();
    target.recordCount({
      taskId: "task-a",
      counts: [
        { lotId: "lot-1", countedUnits: 10 },
        { lotId: "lot-2", countedUnits: 5 },
      ],
      actorId: "operator",
      now: NOW,
    });
    target.recordCount({
      taskId: "task-b",
      counts: [{ lotId: "lot-3", countedUnits: 8 }],
      actorId: "operator",
      now: NOW,
    });
    expect(target.status).toBe("REVIEW");
  });

  it("blocks posting until variances over the threshold are approved", () => {
    const target = started(2);
    target.recordCount({
      taskId: "task-a",
      counts: [
        { lotId: "lot-1", countedUnits: 4, note: "pallet miscount" },
        { lotId: "lot-2", countedUnits: 5 },
      ],
      actorId: "operator",
      now: NOW,
    });
    target.recordCount({
      taskId: "task-b",
      counts: [{ lotId: "lot-3", countedUnits: 7 }],
      actorId: "operator",
      now: NOW,
    });

    expect(target.linesNeedingApproval().map((line) => line.lotNumber)).toEqual(["SG-A"]);
    expect(() => target.post({ actorId: "supervisor", now: NOW })).toThrowError(/must approve the variances/);

    target.approveVariance({ taskId: "task-a", lineId: "line-a1", actorId: "supervisor", now: NOW });
    expect(target.post({ actorId: "supervisor", now: NOW }).status).toBe("POSTED");
  });

  it("emits only non-zero variances as adjustments", () => {
    const target = started(10);
    target.recordCount({
      taskId: "task-a",
      counts: [
        { lotId: "lot-1", countedUnits: 12 },
        { lotId: "lot-2", countedUnits: 5 },
      ],
      actorId: "operator",
      now: NOW,
    });
    target.recordCount({
      taskId: "task-b",
      counts: [{ lotId: "lot-3", countedUnits: 6 }],
      actorId: "operator",
      now: NOW,
    });
    target.post({ actorId: "supervisor", now: NOW });

    expect(target.adjustments()).toEqual([
      expect.objectContaining({ lotNumber: "SG-A", varianceUnits: 2, systemUnits: 10, countedUnits: 12 }),
      expect.objectContaining({ lotNumber: "SG-C", varianceUnits: -2, systemUnits: 8, countedUnits: 6 }),
    ]);
  });

  it("cannot post before every zone is counted", () => {
    expect(() => started().post({ actorId: "supervisor", now: NOW })).toThrowError(/Finish counting every zone/);
  });

  it("cannot cancel after posting", () => {
    const target = started(10);
    target.recordCount({
      taskId: "task-a",
      counts: [
        { lotId: "lot-1", countedUnits: 10 },
        { lotId: "lot-2", countedUnits: 5 },
      ],
      actorId: "operator",
      now: NOW,
    });
    target.recordCount({
      taskId: "task-b",
      counts: [{ lotId: "lot-3", countedUnits: 8 }],
      actorId: "operator",
      now: NOW,
    });
    target.post({ actorId: "supervisor", now: NOW });
    expect(() => target.cancel(NOW)).toThrowError(/posted count cannot be cancelled/);
  });
});
