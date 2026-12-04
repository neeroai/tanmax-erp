// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { describe, expect, it } from "vitest";
import { type MachineTimeInput, machineTimeRefusal, planMachineTime } from "./oee";

describe("machineTimeRefusal", () => {
  it("refuses a done operation", () => {
    expect(machineTimeRefusal("Done", "In Progress")).toBe("Done");
  });
  it("refuses a canceled operation", () => {
    expect(machineTimeRefusal("Canceled", "In Progress")).toBe("Canceled");
  });
  it.each(["Completed", "Closed", "Cancelled"])("refuses a %s job", (status) => {
    expect(machineTimeRefusal("In Progress", status)).toBe("Locked");
  });
  it("accepts an assignable operation", () => {
    expect(machineTimeRefusal("In Progress", "In Progress")).toBeNull();
  });
});

const t = (time: string) => `2026-10-13T${time}.000Z`;
// A work center with operation A loaded since 09:00, an idle machine, a 60 s minimum.
const base = (overrides: Partial<MachineTimeInput> = {}): MachineTimeInput => ({
  now: t("12:00:00"),
  minimumStateSeconds: 60,
  mappedAt: t("08:00:00"),
  currentState: "Idle",
  currentStateAt: t("08:30:00"),
  lastManualChangeAt: null,
  firstUnplannedPressAt: null,
  loads: [{ jobOperationId: "A", from: t("09:00:00"), to: null, assignable: true }],
  blocks: [],
  openMachineEvent: null,
  openUnattributed: null,
  lastMachineEventEndTime: null,
  recordedIntervals: [],
  changes: [],
  ...overrides
});
const run = (from: string, to: string) => [
  { state: "Running" as const, changedAt: t(from) },
  { state: "Idle" as const, changedAt: t(to) }
];

describe("planMachineTime", () => {
  it("inserts a closed event for a run that starts and ends in one sync", () => {
    const result = planMachineTime(base({ changes: run("10:00:00", "10:30:00") }));
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:30:00") }
    ]);
    expect(result).toMatchObject({ currentState: "Idle", currentStateAt: t("10:30:00"), appliedThrough: t("10:30:00"), pendingSince: null });
  });

  it("opens an event on the loaded operation while the machine still runs", () => {
    const result = planMachineTime(base({ changes: [{ state: "Running", changedAt: t("11:00:00") }] }));
    expect(result.writes).toEqual([{ kind: "insertMachineEvent", jobOperationId: "A", startTime: t("11:00:00"), endTime: null }]);
  });

  it("queues the time a maintenance block holds", () => {
    const result = planMachineTime(
      base({ blocks: [{ from: t("10:10:00"), to: t("10:20:00") }], changes: run("10:00:00", "10:30:00") })
    );
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:10:00") },
      { kind: "insertUnattributed", startTime: t("10:10:00"), endTime: t("10:20:00") },
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:20:00"), endTime: t("10:30:00") }
    ]);
  });

  it("splits a run at a load change", () => {
    const result = planMachineTime(
      base({
        loads: [
          { jobOperationId: "A", from: t("09:00:00"), to: t("10:15:00"), assignable: true },
          { jobOperationId: "B", from: t("10:15:00"), to: null, assignable: true }
        ],
        changes: run("10:00:00", "10:30:00")
      })
    );
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:15:00") },
      { kind: "insertMachineEvent", jobOperationId: "B", startTime: t("10:15:00"), endTime: t("10:30:00") }
    ]);
  });

  it("queues a run with no assignable operation loaded, and drops a queue piece under the minimum", () => {
    const refused = planMachineTime(
      base({ loads: [{ jobOperationId: "A", from: t("09:00:00"), to: null, assignable: false }], changes: run("10:00:00", "10:30:00") })
    );
    expect(refused.writes).toEqual([{ kind: "insertUnattributed", startTime: t("10:00:00"), endTime: t("10:30:00") }]);
    const short = planMachineTime(base({ loads: [], changes: run("10:00:00", "10:00:50") }));
    expect(short.writes).toEqual([]);
  });

  it("gives the time after an operator press in the run to the queue", () => {
    // The machine ran from 10:00; the operator pressed Pause at 10:20 and it stopped at 10:40.
    const result = planMachineTime(base({ lastManualChangeAt: t("10:20:00"), changes: run("10:00:00", "10:40:00") }));
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:20:00") },
      { kind: "insertUnattributed", startTime: t("10:20:00"), endTime: t("10:40:00") }
    ]);
  });

  it("never records time an event or a queue row already holds", () => {
    const result = planMachineTime(
      base({
        recordedIntervals: [{ id: "ev", kind: "event", startTime: t("10:05:00"), endTime: t("10:25:00") }],
        changes: run("10:00:00", "10:30:00")
      })
    );
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:05:00") },
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:25:00"), endTime: t("10:30:00") }
    ]);
  });

  it("moves an open sensor event to the queue where its operation was unloaded", () => {
    const result = planMachineTime(
      base({
        currentState: "Running",
        currentStateAt: t("10:00:00"),
        loads: [{ jobOperationId: "A", from: t("09:00:00"), to: t("10:45:00"), assignable: false }],
        openMachineEvent: { id: "ev", jobOperationId: "A", startTime: t("10:00:00"), system: true },
        recordedIntervals: [{ id: "ev", kind: "event", startTime: t("10:00:00"), endTime: null }]
      })
    );
    expect(result.writes).toEqual([
      { kind: "closeMachineEvent", productionEventId: "ev", endTime: t("10:45:00") },
      { kind: "insertUnattributed", startTime: t("10:45:00"), endTime: null }
    ]);
  });

  it("keeps an operator's open event across a load change but ends it at a block start", () => {
    const operator = {
      currentState: "Running" as const,
      currentStateAt: t("10:00:00"),
      lastManualChangeAt: t("10:00:00"),
      openMachineEvent: { id: "op", jobOperationId: "A", startTime: t("10:00:00"), system: false },
      recordedIntervals: [{ id: "op", kind: "event" as const, startTime: t("10:00:00"), endTime: null }]
    };
    const loadChange = planMachineTime(
      base({
        ...operator,
        loads: [
          { jobOperationId: "A", from: t("09:00:00"), to: t("11:00:00"), assignable: true },
          { jobOperationId: "B", from: t("11:00:00"), to: null, assignable: true }
        ]
      })
    );
    expect(loadChange.writes).toEqual([]);
    const blocked = planMachineTime(base({ ...operator, blocks: [{ from: t("11:00:00"), to: null }] }));
    expect(blocked.writes).toEqual([
      { kind: "closeMachineEvent", productionEventId: "op", endTime: t("11:00:00") },
      { kind: "insertUnattributed", startTime: t("11:00:00"), endTime: null }
    ]);
  });

  it("ends an operator's open event when the machine stops", () => {
    const result = planMachineTime(
      base({
        currentState: "Running",
        currentStateAt: t("10:00:00"),
        lastManualChangeAt: t("10:00:00"),
        openMachineEvent: { id: "op", jobOperationId: "A", startTime: t("10:00:00"), system: false },
        recordedIntervals: [{ id: "op", kind: "event", startTime: t("10:00:00"), endTime: null }],
        changes: [{ state: "Idle", changedAt: t("10:40:00") }]
      })
    );
    expect(result.writes).toEqual([{ kind: "closeMachineEvent", productionEventId: "op", endTime: t("10:40:00") }]);
  });

  it("keeps a last change under the minimum pending and drops a short middle state", () => {
    const pending = planMachineTime(
      base({ now: t("10:00:30"), changes: [{ state: "Running", changedAt: t("10:00:00") }] })
    );
    expect(pending).toEqual({ writes: [], currentState: "Idle", currentStateAt: t("08:30:00"), appliedThrough: null, pendingSince: t("10:00:00") });
    // A 20 s Idle inside a run is noise: the run is one event.
    const blip = planMachineTime(
      base({
        changes: [
          { state: "Running", changedAt: t("10:00:00") },
          { state: "Idle", changedAt: t("10:10:00") },
          { state: "Running", changedAt: t("10:10:20") },
          { state: "Idle", changedAt: t("10:30:00") }
        ]
      })
    );
    expect(blip.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:30:00") }
    ]);
  });

  it("starts a run at the first of repeated Running reports", () => {
    const result = planMachineTime(
      base({
        changes: [
          { state: "Running", changedAt: t("10:00:00") },
          { state: "Running", changedAt: t("10:00:30") },
          { state: "Idle", changedAt: t("10:30:00") }
        ]
      })
    );
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:30:00") }
    ]);
  });

  it("removes open queue time a late stop shows the machine never ran", () => {
    // An earlier sync opened queue time at 10:10 (A unloaded); the provider then reports a stop at 10:05.
    const result = planMachineTime(
      base({
        currentState: "Running",
        currentStateAt: t("10:00:00"),
        loads: [{ jobOperationId: "A", from: t("09:00:00"), to: t("10:10:00"), assignable: true }],
        lastMachineEventEndTime: t("10:10:00"),
        openUnattributed: { id: "q", startTime: t("10:10:00") },
        recordedIntervals: [
          { id: "ev", kind: "event", startTime: t("10:00:00"), endTime: t("10:10:00") },
          { id: "q", kind: "unattributed", startTime: t("10:10:00"), endTime: null }
        ],
        changes: [{ state: "Idle", changedAt: t("10:05:00") }]
      })
    );
    expect(result.writes).toEqual([{ kind: "deleteUnattributed", unattributedId: "q" }]);
    expect(result).toMatchObject({ currentState: "Idle", currentStateAt: t("10:05:00") });
  });

  it("starts a first sync from the state before the mapping, at the mapping time", () => {
    const result = planMachineTime(
      base({
        currentState: null,
        currentStateAt: null,
        mappedAt: t("10:00:00"),
        changes: [
          { state: "Running", changedAt: t("09:00:00") },
          { state: "Idle", changedAt: t("10:30:00") }
        ]
      })
    );
    expect(result.writes).toEqual([
      { kind: "insertMachineEvent", jobOperationId: "A", startTime: t("10:00:00"), endTime: t("10:30:00") }
    ]);
  });

  it("trims the queue rows a late stop falls inside", () => {
    // Running since 10:00; the press at 10:40 closed queue rows; the provider
    // reports late that the machine stopped at 10:20.
    const result = planMachineTime(
      base({
        currentState: "Running",
        currentStateAt: t("10:00:00"),
        loads: [],
        lastManualChangeAt: t("10:40:00"),
        lastMachineEventEndTime: null,
        recordedIntervals: [
          { id: "q1", kind: "unattributed", startTime: t("10:00:00"), endTime: t("10:30:00") },
          { id: "q2", kind: "unattributed", startTime: t("10:30:00"), endTime: t("10:40:00") }
        ],
        changes: [{ state: "Idle", changedAt: t("10:20:00") }]
      })
    );
    expect(result.writes).toEqual([
      { kind: "updateUnattributed", unattributedId: "q1", startTime: t("10:00:00"), endTime: t("10:20:00") },
      { kind: "deleteUnattributed", unattributedId: "q2" }
    ]);
  });

  it("records the time between two presses no sync saw", () => {
    const result = planMachineTime(
      base({
        currentState: "Running",
        currentStateAt: t("09:00:00"),
        firstUnplannedPressAt: t("10:00:00"),
        lastManualChangeAt: t("10:10:00"),
        lastMachineEventEndTime: t("10:00:00"),
        openMachineEvent: { id: "second", jobOperationId: "A", startTime: t("10:10:00"), system: false },
        recordedIntervals: [
          { id: "first", kind: "event", startTime: t("09:30:00"), endTime: t("10:00:00") },
          { id: "second", kind: "event", startTime: t("10:10:00"), endTime: null }
        ]
      })
    );
    expect(result.writes).toEqual([{ kind: "insertUnattributed", startTime: t("10:00:00"), endTime: t("10:10:00") }]);
  });
});
