// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  actor: { name: "actor" },
  system: { name: "system" },
  userDownload: vi.fn(),
  systemDownload: vi.fn(),
  serviceRole: vi.fn()
}));

vi.mock("@carbon/auth/auth.server", () => ({
  authorize: vi.fn(async () => ({ companyId: "company1", client: state.actor }))
}));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: state.serviceRole
}));
vi.mock("@carbon/logger", () => ({
  getLogger: () => ({ error: vi.fn(), warning: vi.fn() })
}));
vi.mock("@carbon/files", async (importOriginal) => {
  const original = await importOriginal<typeof import("@carbon/files")>();
  return {
    ...original,
    storage: (client: unknown) => {
      const download = client === state.actor ? state.userDownload : state.systemDownload;
      return { company: () => ({ download }), from: () => ({ download }) };
    }
  };
});

import { loader as erpLoader } from "../app/routes/file+/preview+/$bucket.$";
import { loader as mesLoader } from "../../mes/app/routes/file+/preview+/$bucket.$";

for (const [app, loader] of [["ERP", erpLoader], ["MES", mesLoader]] as const) {
  describe(`${app} visit file preview`, () => {
    const request = new Request("https://synthetic.invalid/file/preview");
    const load = (path: string, bucket = "company1") =>
      loader({ request, params: { bucket, "*": path }, context: {} } as never);

    beforeEach(() => {
      vi.clearAllMocks();
      state.serviceRole.mockResolvedValue(state.system);
      const answer = { data: new Blob(["synthetic"], { type: "image/png" }), error: null };
      state.userDownload.mockResolvedValue(answer);
      state.systemDownload.mockResolvedValue(answer);
    });

    it.each([
      "company1/service-visit/visit1/signature.png",
      "company1/service-visit/visit1/signatures/token.png",
      "company1/%2573ervice-visit/visit1/photo.png"
    ])("uses caller storage for a visit, including historical and encoded paths: %s", async (path) => {
      const response = await load(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(state.userDownload).toHaveBeenCalledOnce();
      expect(state.serviceRole).not.toHaveBeenCalled();
    });

    it("does not fall back to the service role after a denied user download", async () => {
      state.userDownload.mockResolvedValue({ data: null, error: { message: "not found", statusCode: "404" } });
      const response = await load("company1/service-visit/visit2/photo.png");
      expect(response.status).not.toBe(200);
      expect(state.userDownload).toHaveBeenCalledOnce();
      expect(state.serviceRole).not.toHaveBeenCalled();
    });

    it.each([
      "company1/service-visit-request/request1/photo.png",
      "company1/%2573ervice-visit-request/request1/photo.png",
      "company1/service-visit-request%252Frequest1%252Fphoto.png"
    ])("refuses request attachments before selecting a privileged client: %s", async (path) => {
      expect((await load(path)).status).toBe(403);
      expect(state.serviceRole).not.toHaveBeenCalled();
      expect(state.userDownload).not.toHaveBeenCalled();
      expect(state.systemDownload).not.toHaveBeenCalled();
    });

    it("rejects another company and retains the existing path for other files", async () => {
      expect((await load("company2/service-visit/visit/photo.png", "company2")).status).toBe(403);
      expect(state.userDownload).not.toHaveBeenCalled();
      expect(state.serviceRole).not.toHaveBeenCalled();
      const response = await load("company1/other/document.png");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("immutable");
      expect(state.systemDownload).toHaveBeenCalledOnce();
    });
  });
}
