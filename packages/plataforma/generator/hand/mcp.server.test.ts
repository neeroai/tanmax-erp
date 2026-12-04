// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { describe, expect, it, vi } from "vitest";
import { serveMcpRequest } from "./mcp.server";

const read = { name: "items_get", classification: "READ", schema: { properties: { id: { type: "string" } } }, paginates: false };
const destructive = { ...read, name: "items_delete", classification: "DESTRUCTIVE" };
function setup() {
  const callOperation = vi.fn(async () => ({ success: true, data: [{ id: "1" }, { id: "2" }] }));
  const deps = { callOperation, operationsByName: new Map([[read.name, read], [destructive.name, destructive]]), isListOperation: () => true, catalogSearch: { search: async () => ({ matches: [read], total: 1 }) }, toolMetadata: { tools: [read, destructive] } };
  const request = (body: unknown) => serveMcpRequest(new Request("http://localhost/api/mcp", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), {}, "2026-11-28", deps);
  const rpc = async (method: string, params: unknown = {}) => (await request({ jsonrpc: "2.0", id: 1, method, params })).json();
  const call = (name: string, args: unknown) => rpc("tools/call", { name, arguments: args });
  return { request, rpc, call, callOperation };
}
describe("MCP server", () => {
  it("negotiates supported versions and falls back", async () => {
    const { rpc } = setup();
    for (const version of ["2025-06-18", "2025-03-26", "unknown"]) expect((await rpc("initialize", { protocolVersion: version })).result.protocolVersion).toBe(version === "unknown" ? "2025-06-18" : version);
  });
  it("lists the four meta-tools", async () => { expect((await setup().rpc("tools/list")).result.tools.map((t: { name: string }) => t.name)).toEqual(["search_tools", "describe_tool", "call_tool", "call_destructive_tool"]); });
  it("refuses unknown, destructive, non-destructive, and unknown argument calls before dispatch", async () => {
    const { call, callOperation } = setup();
    expect((await call("call_tool", { name: "items_ge" })).result.content[0].text).toContain("Did you mean:");
    expect((await call("call_tool", { name: destructive.name })).result.isError).toBe(true);
    expect((await call("call_destructive_tool", { name: read.name })).result.isError).toBe(true);
    expect((await call("call_tool", { name: read.name, arguments: { extra: 1 } })).result.isError).toBe(true);
    expect(callOperation).not.toHaveBeenCalled();
  });
  it("pages full lists and accepts JSON arguments", async () => {
    const { call, callOperation } = setup();
    const result = await call("call_tool", { name: read.name, arguments: '{"limit":1,"offset":1}', fields: ["id"] });
    expect(callOperation).toHaveBeenCalledWith(read.name, {}, {});
    expect(result.result.content[0].text).toContain("2");
  });
  it("handles notifications, malformed JSON and batches", async () => {
    const { request } = setup();
    expect((await request({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await (await request("{" )).json()).error.code).toBe(-32700);
    const batch = await (await request([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }])).json();
    expect(batch).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });
});
