// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { once } from "node:events";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { legacyVisitClient } from "./legacy-visits-client.server";

describe("legacy visits source", () => {
  it("requires both values and refuses credentials or unsafe protocols in the origin", () => {
    expect(legacyVisitClient(undefined, "synthetic-key")).toBeNull();
    expect(legacyVisitClient("https://example.invalid", undefined)).toBeNull();
    expect(
      legacyVisitClient(
        "https://user:password@example.invalid",
        "synthetic-key"
      )
    ).toBeNull();
    expect(
      legacyVisitClient(
        "https://example.invalid/?redirect=elsewhere",
        "synthetic-key"
      )
    ).toBeNull();
    expect(
      legacyVisitClient("http://example.invalid", "synthetic-key")
    ).toBeNull();
    expect(
      legacyVisitClient("file:///tmp/example", "synthetic-key")
    ).toBeNull();
  });

  it("checks the supplied bearer token with the configured source on every call", async () => {
    const calls: string[] = [];
    const server = createServer((request, response) => {
      calls.push(`${request.method} ${request.url}`);
      response.setHeader("content-type", "application/json");
      if (request.headers.authorization !== "Bearer synthetic-valid-token") {
        response.statusCode = 401;
        response.end(JSON.stringify({ message: "Invalid token" }));
        return;
      }
      response.end(
        JSON.stringify({
          id: "00000000-0000-4000-8000-000000000001",
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-01-01T00:00:00Z"
        })
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("No local listener");
      const client = legacyVisitClient(
        `http://127.0.0.1:${address.port}`,
        "synthetic-key"
      );
      if (!client) throw new Error("The isolated source must be configurable");
      const valid = await client.auth.getUser("synthetic-valid-token");
      const invalid = await client.auth.getUser("synthetic-invalid-token");
      expect(valid.data.user?.id).toBe("00000000-0000-4000-8000-000000000001");
      expect(invalid.error).toBeTruthy();
      expect(calls).toEqual(["GET /auth/v1/user", "GET /auth/v1/user"]);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
