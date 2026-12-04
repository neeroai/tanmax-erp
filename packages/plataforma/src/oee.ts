// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { UNAVAILABLE_MESSAGE } from "./_inert";

export type OeeDevice = any;
export type OeeProvider = {
  id: string;
  validate: (...args: any[]) => Promise<any>;
  listDevices: (...args: any[]) => Promise<any[]>;
  listStateChanges: (
    device: any,
    window: { since: string; until: string }
  ) => Promise<any[]>;
  [key: string]: any;
};
export type OeeStateChange = any;
export class OeeProviderUnavailableError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "OeeProviderUnavailableError";
  }
}

import type { Database } from "@carbon/database";
import { isJobLocked } from "@carbon/utils";

export function machineTimeRefusal(
  operationStatus: string | null | undefined,
  jobStatus: string | null | undefined
): "Done" | "Canceled" | "Locked" | null {
  if (operationStatus === "Done") return "Done";
  if (operationStatus === "Canceled") return "Canceled";
  if (isJobLocked(jobStatus)) return "Locked";
  return null;
}

// ── planMachineTime: the attribution engine (git show 1cc5e2db8:.claude/rules/oee-provider.md,
// "Attribution rules"). Pure: no database, no env, no clock (`now` is passed).
// Every instant it writes is one it was given; it only compares them, with
// Date.parse on absolute ISO instants (date-handling.md, narrow exception).

export type MachineState = Database["public"]["Enums"]["machineState"];
export type LoadPeriod = {
  jobOperationId: string;
  from: string;
  to: string | null;
  assignable: boolean;
};
export type BlockPeriod = { from: string; to: string | null };
export type RecordedInterval = {
  id: string;
  kind: "event" | "unattributed";
  startTime: string;
  endTime: string | null;
};

export type MachineTimeInput = {
  now: string;
  minimumStateSeconds: number;
  mappedAt: string;
  currentState: MachineState | null;
  currentStateAt: string | null;
  lastManualChangeAt: string | null;
  firstUnplannedPressAt: string | null;
  loads: LoadPeriod[];
  blocks: BlockPeriod[];
  openMachineEvent: {
    id: string;
    jobOperationId: string | null;
    startTime: string;
    system: boolean;
  } | null;
  openUnattributed: { id: string; startTime: string } | null;
  lastMachineEventEndTime: string | null;
  recordedIntervals: RecordedInterval[];
  changes: { state: MachineState; changedAt: string }[];
};

export type MachineTimeWrite =
  | {
      kind: "insertMachineEvent";
      jobOperationId: string;
      startTime: string;
      endTime: string | null;
    }
  | { kind: "closeMachineEvent"; productionEventId: string; endTime: string }
  | { kind: "insertUnattributed"; startTime: string; endTime: string | null }
  | { kind: "closeUnattributed"; unattributedId: string; endTime: string }
  | {
      kind: "updateUnattributed";
      unattributedId: string;
      startTime: string;
      endTime: string;
    }
  | { kind: "deleteUnattributed"; unattributedId: string };

export type MachineTimePlan = {
  writes: MachineTimeWrite[];
  currentState: MachineState | null;
  currentStateAt: string | null;
  /** The newest change the plan consumed; null when it consumed none. */
  appliedThrough: string | null;
  /** A last change not yet lasted minimumStateSeconds; the next sync reads it again. */
  pendingSince: string | null;
};

type Owner = { kind: "queue" } | { kind: "operation"; jobOperationId: string };
type Held = {
  id: string | null;
  kind: "event" | "unattributed";
  start: string;
  end: string | null;
  recorded: boolean;
};

const at = (iso: string) => Date.parse(iso);
const isBefore = (a: string, b: string) => at(a) < at(b);
const sameOwner = (a: Owner, b: Owner) =>
  a.kind === b.kind &&
  (a.kind === "queue" ||
    a.jobOperationId === (b as { jobOperationId: string }).jobOperationId);

export function planMachineTime(input: MachineTimeInput): MachineTimePlan {
  const { now, minimumStateSeconds, loads, blocks } = input;
  const minimumMs = Math.max(0, minimumStateSeconds) * 1000;
  const lasted = (from: string, to: string) => at(to) - at(from) >= minimumMs;
  const presses = [
    input.firstUnplannedPressAt,
    input.lastManualChangeAt
  ].filter((p): p is string => p !== null);
  const writes: MachineTimeWrite[] = [];

  const held: Held[] = input.recordedIntervals.map((r) => ({
    id: r.id,
    kind: r.kind,
    start: r.startTime,
    end: r.endTime,
    recorded: true
  }));
  const heldFor = (id: string, kind: Held["kind"], start: string) => {
    const found = held.find((h) => h.id === id && h.kind === kind);
    if (found) return found;
    const added: Held = { id, kind, start, end: null, recorded: true };
    held.push(added);
    return added;
  };
  let openEvent = input.openMachineEvent
    ? {
        ...input.openMachineEvent,
        held: heldFor(
          input.openMachineEvent.id,
          "event",
          input.openMachineEvent.startTime
        )
      }
    : null;
  let openRow = input.openUnattributed
    ? {
        ...input.openUnattributed,
        held: heldFor(
          input.openUnattributed.id,
          "unattributed",
          input.openUnattributed.startTime
        )
      }
    : null;

  // Rules 1-4 of "Attribution rules": blocked, after a press in this run,
  // the assignable loaded operation, else the queue.
  const ownerAt = (moment: string, runStart: string): Owner => {
    const m = at(moment);
    if (blocks.some((b) => at(b.from) <= m && (b.to === null || m < at(b.to))))
      return { kind: "queue" };
    if (presses.some((p) => at(runStart) < at(p) && at(p) <= m))
      return { kind: "queue" };
    const load = loads.find(
      (l) => at(l.from) <= m && (l.to === null || m < at(l.to))
    );
    return load?.assignable
      ? { kind: "operation", jobOperationId: load.jobOperationId }
      : { kind: "queue" };
  };
  // The owner changes only at an edge: a load or block begins or ends, or a press.
  const edgesWithin = (from: string, to: string | null) => {
    const candidates = [
      ...loads.flatMap((l) => [l.from, l.to]),
      ...blocks.flatMap((b) => [b.from, b.to]),
      ...presses
    ].filter(
      (e): e is string =>
        e !== null &&
        at(e) > at(from) &&
        (to === null ? at(e) <= at(now) : at(e) < at(to))
    );
    const unique = new Map(candidates.map((e) => [at(e), e]));
    return [...unique.entries()].sort((a, b) => a[0] - b[0]).map(([, e]) => e);
  };

  // The parts of [from, to) that no Machine event or unattributed row holds.
  // `to` null runs up to now with the machine still running.
  const unheld = (from: string, to: string | null) => {
    const segments: { from: string; to: string | null }[] = [];
    let cursor: string | null = from;
    const overlapping = held
      .filter(
        (h) =>
          (h.end === null || at(h.end) > at(from)) &&
          (to === null || at(h.start) < at(to))
      )
      .sort((a, b) => at(a.start) - at(b.start));
    for (const h of overlapping) {
      if (cursor === null) break;
      if (at(h.start) > at(cursor))
        segments.push({ from: cursor, to: h.start });
      if (h.end === null) cursor = null;
      else if (at(h.end) > at(cursor)) cursor = h.end;
    }
    if (cursor !== null && (to === null || at(cursor) < at(to)))
      segments.push({ from: cursor, to });
    return segments;
  };

  // "Recording a stretch": unheld parts, split at edges, each piece to its owner.
  const recordRun = (from: string, to: string | null, runStart: string) => {
    if (to !== null && at(to) <= at(from)) return;
    for (const segment of unheld(from, to)) {
      const bounds = [segment.from, ...edgesWithin(segment.from, segment.to)];
      const pieces: { owner: Owner; from: string; to: string | null }[] = [];
      bounds.forEach((start, i) => {
        const end = i + 1 < bounds.length ? bounds[i + 1]! : segment.to;
        const owner = ownerAt(start, runStart);
        const last = pieces[pieces.length - 1];
        if (last && sameOwner(last.owner, owner)) last.to = end;
        else pieces.push({ owner, from: start, to: end });
      });
      for (const piece of pieces) {
        if (piece.owner.kind === "operation") {
          writes.push({
            kind: "insertMachineEvent",
            jobOperationId: piece.owner.jobOperationId,
            startTime: piece.from,
            endTime: piece.to
          });
          held.push({
            id: null,
            kind: "event",
            start: piece.from,
            end: piece.to,
            recorded: false
          });
        } else if (lasted(piece.from, piece.to ?? now)) {
          writes.push({
            kind: "insertUnattributed",
            startTime: piece.from,
            endTime: piece.to
          });
          held.push({
            id: null,
            kind: "unattributed",
            start: piece.from,
            end: piece.to,
            recorded: false
          });
        }
      }
    }
  };

  const closeEvent = (endTime: string) => {
    if (!openEvent) return;
    writes.push({
      kind: "closeMachineEvent",
      productionEventId: openEvent.id,
      endTime
    });
    openEvent.held.end = endTime;
    openEvent = null;
  };
  const closeRow = (endTime: string) => {
    if (!openRow) return;
    writes.push({
      kind: "closeUnattributed",
      unattributedId: openRow.id,
      endTime
    });
    openRow.held.end = endTime;
    openRow = null;
  };

  // "Open time follows its owner": a system slot closes at the first edge where
  // the owner is no longer its own; an operator's event only at a block start.
  const followOwner = (until: string | null, runStart: string) => {
    if (openEvent && (until === null || isBefore(openEvent.startTime, until))) {
      const edges = edgesWithin(openEvent.startTime, until);
      const event = openEvent;
      const leaves = event.system
        ? edges.find((e) => {
            const owner = ownerAt(e, runStart);
            return (
              owner.kind !== "operation" ||
              owner.jobOperationId !== event.jobOperationId
            );
          })
        : edges.find((e) =>
            blocks.some((b) => b.from === e || at(b.from) === at(e))
          );
      if (leaves) closeEvent(leaves);
    }
    if (openRow && (until === null || isBefore(openRow.startTime, until))) {
      const leaves = edgesWithin(openRow.startTime, until).find(
        (e) => ownerAt(e, runStart).kind !== "queue"
      );
      if (leaves) closeRow(leaves);
    }
  };

  // "A late stop trims the queue": closed unattributed rows inside the idle stretch.
  const trimQueue = (idleFrom: string, idleTo: string) => {
    for (const h of held) {
      if (
        !h.recorded ||
        h.kind !== "unattributed" ||
        h.id === null ||
        h.end === null
      )
        continue;
      if (!(isBefore(h.start, idleTo) && isBefore(idleFrom, h.end))) continue;
      const keepsHead = isBefore(h.start, idleFrom);
      const keepsTail = isBefore(idleTo, h.end);
      const end = h.end;
      if (!keepsHead && !keepsTail) {
        writes.push({ kind: "deleteUnattributed", unattributedId: h.id });
        h.end = h.start;
      } else if (keepsHead) {
        writes.push({
          kind: "updateUnattributed",
          unattributedId: h.id,
          startTime: h.start,
          endTime: idleFrom
        });
        h.end = idleFrom;
        if (keepsTail) {
          writes.push({
            kind: "insertUnattributed",
            startTime: idleTo,
            endTime: end
          });
          held.push({
            id: null,
            kind: "unattributed",
            start: idleTo,
            end,
            recorded: false
          });
        }
      } else {
        writes.push({
          kind: "updateUnattributed",
          unattributedId: h.id,
          startTime: idleTo,
          endTime: end
        });
        h.start = idleTo;
      }
    }
  };

  let state = input.currentState;
  let stateAt = input.currentStateAt;
  let appliedThrough: string | null = null;
  let pendingSince: string | null = null;
  // "Repeated reports of one state are one run: the first starts it, the
  // last is how far it was read" (`readTo`).
  let changes: { state: MachineState; changedAt: string; readTo: string }[] =
    [];
  for (const change of [...input.changes].sort(
    (a, b) => at(a.changedAt) - at(b.changedAt)
  )) {
    const last = changes[changes.length - 1];
    if (last && last.state === change.state) last.readTo = change.changedAt;
    else changes.push({ ...change, readTo: change.changedAt });
  }

  // First sync: the last change before the mapping is the start state, at the
  // mapping time; nothing before the mapping is charged.
  if (state === null) {
    const before = changes.filter((c) => at(c.changedAt) <= at(input.mappedAt));
    const last = before[before.length - 1];
    if (last) {
      state = last.state;
      stateAt = input.mappedAt;
      appliedThrough = last.readTo;
    }
    changes = changes.filter((c) => at(c.changedAt) > at(input.mappedAt));
  }

  // A run already going when the plan starts resumes after the latest Machine end.
  let runStart = state === "Running" ? (stateAt ?? input.mappedAt) : null;
  let recordFrom =
    runStart !== null &&
    input.lastMachineEventEndTime !== null &&
    isBefore(runStart, input.lastMachineEventEndTime)
      ? input.lastMachineEventEndTime
      : runStart;

  // Debounce: a state shorter than the minimum is dropped; the last waits.
  const kept: typeof changes = [];
  for (const [i, change] of changes.entries()) {
    const next = changes[i + 1]?.changedAt ?? now;
    if (lasted(change.changedAt, next)) kept.push(change);
    else if (i === changes.length - 1) pendingSince = change.changedAt;
    else appliedThrough = change.readTo;
  }

  for (const [i, change] of kept.entries()) {
    appliedThrough = change.readTo;
    if (change.state === state) continue;
    if (change.state === "Running") {
      state = "Running";
      stateAt = change.changedAt;
      runStart = change.changedAt;
      recordFrom = change.changedAt;
      continue;
    }
    if (state === "Running" && runStart !== null && recordFrom !== null) {
      followOwner(change.changedAt, runStart);
      if (openEvent && isBefore(openEvent.startTime, change.changedAt))
        closeEvent(change.changedAt);
      // A stop reported late, before time an earlier sync opened: the sensor's
      // slot ends where it began (nothing charged); the queue row goes.
      else if (openEvent?.system) closeEvent(openEvent.startTime);
      if (openRow && isBefore(openRow.startTime, change.changedAt))
        closeRow(change.changedAt);
      else if (openRow) {
        writes.push({ kind: "deleteUnattributed", unattributedId: openRow.id });
        openRow.held.end = openRow.held.start;
        openRow = null;
      }
      recordRun(recordFrom, change.changedAt, runStart);
      const lastPress = input.lastManualChangeAt;
      if (lastPress !== null && at(change.changedAt) <= at(lastPress)) {
        const nextRun = kept
          .slice(i + 1)
          .find((c) => c.state === "Running")?.changedAt;
        trimQueue(change.changedAt, nextRun ?? lastPress);
      }
    }
    state = change.state;
    stateAt = change.changedAt;
    runStart = null;
    recordFrom = null;
  }

  // Steady state: a running machine records up to now, by owner.
  if (state === "Running" && runStart !== null && recordFrom !== null) {
    followOwner(null, runStart);
    recordRun(recordFrom, null, runStart);
  }

  return {
    writes,
    currentState: state,
    currentStateAt: stateAt,
    appliedThrough,
    pendingSince
  };
}
