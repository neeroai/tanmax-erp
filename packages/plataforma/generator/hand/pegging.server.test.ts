// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import type { GroupPegInput } from "./pegging";
import { type CurrentPeg, diffPegs, insertWaves, type PlannedPeg, planGroupPegs } from "./pegging.server";

const demand = (projectId: string, needDate: string, quantity: number, overrides: Record<string, unknown> = {}) => ({
  projectId,
  projectElementId: null,
  priority: 100,
  sourceType: "Project Material",
  sourceId: `pem-${projectId}`,
  needDate,
  quantity,
  ...overrides
});
const supply = (supplyType: string, supplyId: string, quantity: number, overrides: Record<string, unknown> = {}) => ({
  supplyType,
  supplyId,
  ownerProjectId: null,
  availableDate: "2026-12-01",
  quantity,
  ...overrides
});
const input = (demands: unknown[], supplies: unknown[], overrides: Partial<GroupPegInput> = {}): GroupPegInput => ({
  planningGroupId: "pg-1",
  itemId: "item-1",
  locationId: "loc-1",
  demands: demands as never,
  supplies: supplies as never,
  ...overrides
});
function current(overrides: Partial<CurrentPeg> = {}): CurrentPeg {
  return {
    id: "peg-1",
    planningGroupId: "pg-1",
    itemId: "item-1",
    locationId: "loc-1",
    projectId: "A",
    projectElementId: null,
    demandSourceType: "Project Material",
    demandSourceId: "pem-A",
    needDate: "2026-12-10",
    supplyType: "Purchase Order Line",
    supplyId: "pol-1",
    parentPegId: null,
    quantity: 5,
    state: "Soft",
    exception: null,
    ...overrides
  };
}
const plan = (inputs: GroupPegInput[], rule = "Earliest Need", cur: CurrentPeg[] = [], priorities = {}) =>
  planGroupPegs({ inputs, current: cur, priorityRuleByGroup: { "pg-1": rule }, priorityByProject: priorities });
const brief = (pegs: PlannedPeg[]) => pegs.map((p) => [p.projectId, p.supplyId, p.quantity]);

describe("planGroupPegs", () => {
  it("covers a member from its own stock first and pegs only the rest to grouped supply", () => {
    const { pegs } = plan([
      input([demand("A", "2026-12-10", 10)], [supply("Stock", "A", 4, { ownerProjectId: "A" }), supply("Purchase Order Line", "pol-1", 20)])
    ]);
    expect(brief(pegs)).toEqual([["A", "pol-1", 6]]);
  });

  it("serves the earliest need first, or the higher priority project under Project Priority", () => {
    const segment = input(
      [demand("A", "2026-12-20", 6, { priority: 1 }), demand("B", "2026-12-05", 6, { priority: 2 })],
      [supply("Purchase Order Line", "pol-1", 8)]
    );
    expect(brief(plan([segment], "Earliest Need").pegs)).toEqual([
      ["B", "pol-1", 6],
      ["A", "pol-1", 2]
    ]);
    expect(brief(plan([segment], "Project Priority").pegs)).toEqual([
      ["A", "pol-1", 6],
      ["B", "pol-1", 2]
    ]);
  });

  it("takes grouped supply in arrival order", () => {
    const { pegs } = plan([
      input(
        [demand("A", "2026-12-10", 5)],
        [supply("Job", "job-late", 5, { availableDate: "2026-12-20" }), supply("Purchase Order Line", "pol-early", 3, { availableDate: "2026-12-02" })]
      )
    ]);
    expect(brief(pegs)).toEqual([
      ["A", "pol-early", 3],
      ["A", "job-late", 2]
    ]);
  });

  it("keeps a manual peg's supply and demand, and flags it when its demand is gone", () => {
    const manual = current({ id: "man-1", state: "Manual", supplyId: "pol-1", quantity: 4 });
    const kept = plan(
      [input([demand("A", "2026-12-10", 6), demand("B", "2026-12-11", 6)], [supply("Purchase Order Line", "pol-1", 6)])],
      "Earliest Need",
      [manual]
    );
    // pol-1 has 2 left after the manual 4; A still needs 2, B gets nothing.
    expect(brief(kept.pegs)).toEqual([["A", "pol-1", 2]]);
    expect(kept.exceptions).toEqual([]);

    const gone = plan([input([demand("B", "2026-12-11", 6)], [supply("Purchase Order Line", "pol-1", 6)])], "Earliest Need", [manual]);
    expect(gone.exceptions).toEqual([{ id: "man-1", exception: expect.any(String) }]);
    expect(brief(gone.pegs)).toEqual([["B", "pol-1", 2]]);
  });

  it("splits a grouped job's component demand by the job's pegs, in proportion to the job", () => {
    const parent = input([demand("A", "2026-12-10", 6), demand("B", "2026-12-10", 2)], [supply("Job", "job-1", 10)], {
      itemId: "assembly"
    });
    const component = input(
      [demand("", "2026-12-01", 20, { sourceType: "Job Material", sourceId: "job-1", parentSupply: { supplyType: "Job", supplyId: "job-1" } })],
      [supply("Purchase Order Line", "pol-c", 100)],
      { itemId: "lens" }
    );
    // Component listed first: it still waits for the job's own pegs.
    const { pegs } = plan([component, parent]);
    const lens = pegs.filter((p) => p.itemId === "lens");
    // Job of 10 pegs 6 to A and 2 to B: 20 lenses split 12 / 4; the unpegged 2/10 stays common.
    expect(brief(lens)).toEqual([
      ["A", "pol-c", 12],
      ["B", "pol-c", 4]
    ]);
    const jobPegRefs = pegs.filter((p) => p.supplyId === "job-1").map((p) => p.ref);
    expect(lens.map((p) => p.parentRef)).toEqual(jobPegRefs);
  });

  it("splits a partly received job's component demand by its pending pegs only", () => {
    // Job of 10: 5 received (Hard, to A), 5 pending in this run's plan.
    const hard = current({ id: "hard-job", state: "Hard", itemId: "assembly", supplyType: "Job", supplyId: "job-1", quantity: 5 });
    const parent = input([demand("B", "2026-12-10", 5)], [supply("Job", "job-1", 5)], { itemId: "assembly" });
    const component = input(
      [demand("", "2026-12-01", 10, { sourceType: "Job Material", sourceId: "job-1", parentSupply: { supplyType: "Job", supplyId: "job-1" } })],
      [supply("Purchase Order Line", "pol-c", 100)],
      { itemId: "lens" }
    );
    const lens = plan([parent, component], "Earliest Need", [hard]).pegs.filter((p) => p.itemId === "lens");
    expect(brief(lens)).toEqual([["B", "pol-c", 10]]);
  });

  it("flags a manual peg when its whole segment leaves the plan", () => {
    const manual = current({ id: "man-1", state: "Manual" });
    expect(plan([], "Earliest Need", [manual]).exceptions).toEqual([{ id: "man-1", exception: expect.any(String) }]);
  });

  it("lets a Hard peg take nothing from this run's supply", () => {
    const hard = current({ id: "hard-1", state: "Hard", supplyId: "pol-1", quantity: 5 });
    const { pegs, exceptions } = plan([input([demand("A", "2026-12-10", 5)], [supply("Purchase Order Line", "pol-1", 5)])], "Earliest Need", [hard]);
    expect(brief(pegs)).toEqual([["A", "pol-1", 5]]);
    expect(exceptions).toEqual([]);
  });
});

describe("insertWaves", () => {
  it("inserts a three-level chain parent first, then child, then grandchild", () => {
    const peg = (ref: string, parentRef: string | null) => ({ ref, parentRef }) as PlannedPeg;
    const waves = insertWaves([peg("grandchild", "child"), peg("child", "top"), peg("top", null), peg("other", "id:stored")], new Set());
    expect(waves.map((wave) => wave.map((p) => p.ref))).toEqual([["top", "other"], ["child"], ["grandchild"]]);
  });

  it("refuses a peg whose parent is nowhere", () => {
    expect(() => insertWaves([{ ref: "c", parentRef: "lost" } as PlannedPeg], new Set())).toThrow();
  });
});

describe("diffPegs", () => {
  const planned = (overrides: Partial<PlannedPeg> = {}): PlannedPeg => {
    const { id: _id, parentPegId: _p, state: _s, exception: _e, ...rest } = current();
    return { ...rest, ref: "r0", parentRef: null, ...overrides };
  };

  it("keeps an identical peg, supersedes a changed one and inserts its replacement", () => {
    const same = diffPegs([planned()], [current()]);
    expect([...same.keep]).toEqual([["r0", "peg-1"]]);
    expect(same.insert).toEqual([]);
    expect(same.supersede).toEqual([]);

    const changed = diffPegs([planned({ quantity: 7 })], [current()]);
    expect(changed.supersede).toEqual(["peg-1"]);
    expect(changed.insert.map((p) => p.quantity)).toEqual([7]);
  });

  it("supersedes a Soft peg nothing plans, never a Hard or Manual one", () => {
    const result = diffPegs([], [current(), current({ id: "h", state: "Hard" }), current({ id: "m", state: "Manual" })]);
    expect(result.supersede).toEqual(["peg-1"]);
  });

  it("inserts a split child again when its parent job peg is new", () => {
    const child = current({ id: "child-1", itemId: "lens", parentPegId: "peg-1" });
    const parentChanged = diffPegs(
      [planned({ ref: "p", quantity: 9 }), planned({ ref: "c", itemId: "lens", parentRef: "p" })],
      [current(), child]
    );
    expect(parentChanged.supersede.sort()).toEqual(["child-1", "peg-1"]);
    expect(parentChanged.insert.map((p) => p.ref)).toEqual(["p", "c"]);

    const parentKept = diffPegs([planned({ ref: "p" }), planned({ ref: "c", itemId: "lens", parentRef: "p" })], [current(), child]);
    expect(parentKept.supersede).toEqual([]);
    expect(parentKept.insert).toEqual([]);
  });
});
