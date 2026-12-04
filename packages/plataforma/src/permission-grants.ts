// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import type { PageGate } from "@carbon/database/access";
import { MODULES } from "@carbon/database/access";
import type { Level as AccessLevel } from "@carbon/database/access";
import type { GrantSubject } from "@carbon/database/access-write";

type Level = "View" | "Create" | "Edit" | "Delete" | "Full";

/** The page each kind of grant subject is gated by, at the given level. */
export function subjectGates(level: Level): {
  role: PageGate;
  person: PageGate;
  key: PageGate;
} {
  return {
    role: { "users.employeeTypes": level } as PageGate,
    person: { "users.accounts": level } as PageGate,
    key: { "settings.apiKeys": level } as PageGate
  };
}

/** Reading grants: an Accounts or an Employee Types viewer (an Accounts viewer reads roles too). */
export const ACCESS_READER_GATE = {
  anyOf: [{ "users.accounts": "View" }, { "users.employeeTypes": "View" }]
} as { anyOf: PageGate[] };

export const SUBJECT_RULES: {
  role: { feature: string; notFound: string };
  person: { feature: string; notFound: string };
  key: {
    feature: string;
    notFound: string;
    modules: readonly string[];
    selectAllCaps: Record<string, AccessLevel>;
  };
} = {
  role: { feature: "ROLES", notFound: "Employee type not found" },
  person: { feature: "ROLES", notFound: "Person not found" },
  key: {
    feature: "API_KEYS",
    notFound: "API key not found",
    modules: MODULES.map((module) => module.id),
    selectAllCaps: {}
  }
};

export function accessSubject(
  type: "role" | "person" | "key",
  id: string
): GrantSubject {
  return type === "role"
    ? { employeeTypeId: id }
    : type === "person"
      ? { userId: id }
      : { apiKeyId: id };
}
