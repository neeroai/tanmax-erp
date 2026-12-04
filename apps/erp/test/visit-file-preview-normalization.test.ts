// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  actor: {},
  system: {},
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
      const download =
        client === state.actor ? state.userDownload : state.systemDownload;
      return { company: () => ({ download }), from: () => ({ download }) };
    }
  };
});
import { loader as mesLoader } from "../../mes/app/routes/file+/preview+/$bucket.$";
import { loader as erpLoader } from "../app/routes/file+/preview+/$bucket.$";

for (const [app, loader] of [
  ["ERP", erpLoader],
  ["MES", mesLoader]
] as const) {
  describe(`${app} ambiguous visit preview paths`, () => {
    beforeEach(() => {
      vi.clearAllMocks();
      state.serviceRole.mockResolvedValue(state.system);
      const answer = {
        data: new Blob(["synthetic"], { type: "image/png" }),
        error: null
      };
      state.userDownload.mockResolvedValue(answer);
      state.systemDownload.mockResolvedValue(answer);
    });
    it.each([
      "company1//service-visit/visit1/photo.png",
      "company1/%252fservice-visit/visit1/photo.png",
      "company1//service-visit-request/request1/photo.png"
    ])("never uses privileged storage for %s", async (path) => {
      const request = new Request("https://synthetic.invalid/file/preview");
      const response = await loader({
        request,
        params: { bucket: "company1", "*": path },
        context: {}
      } as never);
      expect(response.status).toBe(403);
      expect(state.serviceRole).not.toHaveBeenCalled();
      expect(state.systemDownload).not.toHaveBeenCalled();
    });
  });
}
