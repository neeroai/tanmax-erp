// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import { describe, it, expect } from "vitest";
import { FORMAT_VERSION } from "../../../database/src/datasets/tiers/workflow-definitions";
import { CURRENT_DEFINITION_FORMAT_VERSION } from "../../src/workflows";
import { WORKFLOW_INTEGRATION_CATALOG, createWorkflowCatalog, entityValue, executorFor, fromColumn, fromJson, getNodeHandles, primitiveValue, readWorkflowVersion, resolveValue } from "./workflows";
const base = { id: "n", name: "n", position: { x: 0, y: 0 } };
const literal = (value: any) => ({ kind: "literal", type: { kind: "primitive", of: typeof value }, value } as any);
const ctx = { outputs: {}, catalog: createWorkflowCatalog(), loader: { load: async () => null }, services: {} };
describe("reviewed workflow defects", () => {
  // workflow-engine.md:135 describes executable condition paths.
  it("rejects malformed conditions", () => expect(readWorkflowVersion({ formatVersion: 3, nodes: [{ ...base, type: "condition", data: {} }], edges: [] }).ok).toBe(false));
  // workflow-engine.md:132-134 defines equality and case-insensitive text comparisons.
  it.each([["eq", "A", "A"], ["neq", "A", "B"], ["contains", "Abc", "BC"], ["startsWith", "Abc", "a"]])("executes %s", async (operator, left, right) => {
    const node: any = { ...base, type: "condition", data: { paths: [{ id: "yes", kind: "if", combinator: "and", clauses: [{ left: literal(left), operator, right: literal(right) }] }] } };
    expect((await executorFor(node).execute(node, ctx)).handle).toBe("yes");
  });
  // packages/jobs/src/workflows/engine/walk.ts:47-51 compares exact handles.
  it("uses the lookup output handle", async () => {
    const node: any = { ...base, type: "lookup", data: { entity: "job", returns: "one", match: [] } };
    const result = await executorFor(node).execute(node, { ...ctx, services: { search: async () => ({ ok: true, value: primitiveValue("number", 1) }) } });
    expect(getNodeHandles(node)).toContain(result.handle);
  });
  // apps/erp/app/modules/workflows/ui/Builder/graph.ts:211-223 creates filter nodes.
  it("provides a filter executor", () => expect(executorFor({ ...base, type: "filter", data: {} } as any)).toBeDefined());
  // git show 1cc5e2db8:.claude/rules/workflow-event-catalog.md names the purchase order supplier relation.
  it("converts foreign keys to entities", () => expect(fromColumn({ kind: "entity", of: "supplier" }, "s1")).toEqual(entityValue("supplier", "s1")));
  // apps/erp/app/modules/workflows/ui/Builder/fields/tokenId.test.ts:97 names quantity.
  it("resolves item properties", async () => expect(await resolveValue({ kind: "item", path: ["quantity"] }, { ...ctx, item: { kind: "record", fields: { quantity: primitiveValue("number", 3) } } })).toEqual({ ok: true, value: primitiveValue("number", 3) }));
  // workflow-actions.md:232-239 and end-to-end.test.ts:391-399 name these inputs.
  it("offers action inputs", () => { const c = createWorkflowCatalog(); expect(Object.keys(c.getAction("notify")!.inputs)).toEqual(expect.arrayContaining(["user", "role", "subject", "message"])); expect(c.getAction("salesOrder.create")!.inputs).toHaveProperty("customerId"); });
  // workflow-actions.md:175 and actions/operations.test.ts:221 name these operations.
  it.each(["quote.total", "item.quantityOnHand"])("gates %s using its table", (operation) => { const node: any = { ...base, type: "compute", data: { operation, inputs: {} } }; expect(executorFor(node).permission().length).toBeGreaterThan(0); });
  // OperationCardEditor.tsx:65-72 offers nested fields as a "."-joined path.
  it("plucks a nested field the builder offers", async () => {
    const record = (email: string) => ({ kind: "record", fields: { organizer: { kind: "record", fields: { email: primitiveValue("string", email) } } } });
    const node: any = { ...base, type: "filter", data: { source: { kind: "ref", nodeId: "src", output: "list" }, operations: [{ operation: "pluck", field: "organizer.email" }] } };
    const result = await executorFor(node).execute(node, { ...ctx, outputs: { src: { list: { kind: "list", items: [record("a@x.mx"), record("b@x.mx")] } } } });
    expect(result.outputs.result).toEqual({ kind: "list", items: [primitiveValue("string", "a@x.mx"), primitiveValue("string", "b@x.mx")] });
  });
  // engine/end-to-end.test.ts:295-297 notifies a group through the role input.
  it("takes a group as the notify role", () => expect(createWorkflowCatalog().getAction("notify")!.inputs.role!.type).toEqual({ kind: "entity", of: "group" }));
  // IntegrationNodeForm.tsx:42-47 groups every catalog step by step.piece.name on import.
  it("names the piece of every integration step", () => {
    for (const step of Object.values(WORKFLOW_INTEGRATION_CATALOG)) expect(step.piece).toEqual(expect.objectContaining({ name: expect.any(String), action: expect.any(String) }));
  });
  // A provider may send microseconds (2026-08-31T09:00:00.123456Z); the instant keeps milliseconds.
  it("reads a datetime with microseconds", () =>
    expect(fromJson({ kind: "primitive", of: "date" }, "2026-08-31T09:00:00.123456Z")).toEqual(primitiveValue("date", "2026-08-31T09:00:00.123Z")));
});

it("uses the current seed workflow format version", () => expect(CURRENT_DEFINITION_FORMAT_VERSION).toBe(FORMAT_VERSION));

// .ai/plans/2026-08-17-workflows-compute-node-rename.md:51-55: format 4 is current and v3 entity nodes read as compute.
describe("definition format versions", () => {
  const trigger = { ...base, id: "t", type: "trigger", data: { events: [] } };
  it("reads the current format", () => expect(readWorkflowVersion({ formatVersion: CURRENT_DEFINITION_FORMAT_VERSION, nodes: [trigger], edges: [] }).ok).toBe(true));
  it("renames a v3 entity node to compute and keeps its name", () => {
    const read = readWorkflowVersion({ formatVersion: 3, nodes: [trigger, { ...base, id: "e", name: "entity_0", type: "entity", data: { operation: "update", inputs: {} } }], edges: [] });
    expect(read.ok && read.definition.nodes[1]).toMatchObject({ type: "compute", name: "entity_0" });
  });
  it("rejects a future format", () => expect(readWorkflowVersion({ formatVersion: CURRENT_DEFINITION_FORMAT_VERSION + 1, nodes: [trigger], edges: [] }).ok).toBe(false));
});
