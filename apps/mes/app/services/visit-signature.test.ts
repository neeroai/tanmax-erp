// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { signVisit, visitSignaturePath } from "./visits.service";

it("keeps the first signature when two field clients sign the same visit", async () => {
  const row: {
    id: string;
    companyId: string;
    status: string;
    signaturePath: string | null;
    signedByName: string | null;
  } = {
    id: "visit1",
    companyId: "company1",
    status: "In Progress",
    signaturePath: null,
    signedByName: null
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input
          : input.url
    );
    const matches =
      url.searchParams.get("id") === `eq.${row.id}` &&
      url.searchParams.get("companyId") === `eq.${row.companyId}` &&
      url.searchParams.get("status") === `eq.${row.status}` &&
      (url.searchParams.get("signaturePath") !== "is.null" ||
        row.signaturePath === null);
    if (matches) {
      const body = JSON.parse(String(init?.body)) as {
        signaturePath: string;
        signedByName: string;
      };
      row.signaturePath = body.signaturePath;
      row.signedByName = body.signedByName;
    }
    return new Response(JSON.stringify(matches ? [{ id: row.id }] : []), {
      headers: { "Content-Type": "application/json" }
    });
  };
  const client = createClient<Database>("http://localhost:54321", "anon", {
    global: { fetch }
  });
  const first = await signVisit(client, {
    companyId: "company1",
    visitId: "visit1",
    userId: "worker1",
    signedByName: "First",
    signatureToken: "abcdefghijklmnop"
  });
  const second = await signVisit(client, {
    companyId: "company1",
    visitId: "visit1",
    userId: "worker2",
    signedByName: "Second",
    signatureToken: "ponmlkjihgfedcba"
  });
  expect(first.error).toBeNull();
  expect(first.data).toEqual({ id: "visit1" });
  expect(second.error).toBeNull();
  expect(second.data).toBeNull();
  expect(row.signaturePath).toBe(
    "company1/service-visit/visit1/signatures/abcdefghijklmnop.png"
  );
  expect(row.signedByName).toBe("First");
});

it("builds a separate path inside the visit for each signature attempt", () => {
  expect(visitSignaturePath("company1", "visit1", "abcdefghijklmnop")).toBe(
    "company1/service-visit/visit1/signatures/abcdefghijklmnop.png"
  );
  expect(visitSignaturePath("company1", "visit1", "ponmlkjihgfedcba")).not.toBe(
    visitSignaturePath("company1", "visit1", "abcdefghijklmnop")
  );
});
