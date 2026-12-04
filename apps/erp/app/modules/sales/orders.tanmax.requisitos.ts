// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the four papers an order must have (PED-G1, G2, G6). Each mark is
// a new row and the latest one counts; no mark is «not uploaded», which counts
// as missing. A missing one blocks nothing. Expected values: tanmax-admin
// lib/contextos/pedidos/requisitos-estado.ts and requisito-input.ts.

import { z } from "zod";
import { RECEIPT_MIME_TYPES } from "./orders.tanmax.reglas";

export const REQUIREMENTS = [
  { code: "planos_fichas", needsFile: true },
  { code: "cotizacion_firmada", needsFile: true },
  { code: "oc_sp_cliente", needsFile: true },
  { code: "datos_faltantes", needsFile: false }
] as const;

export type RequirementCode = (typeof REQUIREMENTS)[number]["code"];
export const REQUIREMENT_CODES = REQUIREMENTS.map((r) => r.code) as [
  RequirementCode,
  ...RequirementCode[]
];
export const REQUIREMENT_NOTE_MAX = 500;

export type RequirementMark = {
  id: string;
  requirement: string;
  met: boolean;
  note: string | null;
  hasFile: boolean;
  createdBy: string | null;
  createdAt: string;
};

export type RequirementState = {
  code: RequirementCode;
  needsFile: boolean;
  state: "met" | "pending" | "missing";
  mark: RequirementMark | null;
};

/** The current state of the four, from every mark of the order. */
export function requirementStates(
  marks: readonly RequirementMark[]
): RequirementState[] {
  return REQUIREMENTS.map((requirement) => {
    const mark = marks
      .filter((m) => m.requirement === requirement.code)
      .reduce<RequirementMark | null>(
        (latest, m) =>
          latest === null ||
          Date.parse(m.createdAt) > Date.parse(latest.createdAt)
            ? m
            : latest,
        null
      );
    return {
      ...requirement,
      state: mark === null ? "missing" : mark.met ? "met" : "pending",
      mark
    };
  });
}

export const missingRequirements = (states: readonly RequirementState[]) =>
  states.filter((state) => state.state !== "met");

export const requirementMarkInput = z.object({
  salesOrderId: z.string(),
  requirement: z.enum(REQUIREMENT_CODES),
  met: z.boolean(),
  note: z.string().trim().max(REQUIREMENT_NOTE_MAX).nullable(),
  filePath: z.string().min(1).nullable(),
  fileMimeType: z.enum(RECEIPT_MIME_TYPES).nullable()
});

/** Why a mark cannot be written, or null; the table refuses the same. */
export function requirementRefusal(mark: {
  requirement: RequirementCode;
  met: boolean;
  note: string | null;
  hasFile: boolean;
}): "file" | "note" | null {
  const { needsFile } = REQUIREMENTS.find((r) => r.code === mark.requirement)!;
  if (needsFile && mark.met && !mark.hasFile) return "file";
  if (mark.requirement === "datos_faltantes" && !mark.met && !mark.note) {
    return "note";
  }
  return null;
}

/** The orders whose papers are still chased. */
export const OPEN_ORDER_STATUSES = [
  "Confirmed",
  "Measuring",
  "Measured",
  "In Production",
  "Ready",
  "Installed"
];

/** A production order is internal: it carries none of the customer's papers. */
export const takesRequirements = (tipo: string | null) => tipo !== "produccion";
