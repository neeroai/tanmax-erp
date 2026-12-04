// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the second description level of a partida, its origin and the
// quotable-item rule (COT-A7, A8, A10, B2, B10, B11). All of it lives in
// quoteLine.customFields; no column.

import { EDITABLE_STATUSES } from "./quotes.tanmax.estados";
import { revisionRefusal } from "./quotes.tanmax.revisiones";

/** An item sells from a plan or a manual add only above this list price (COT-B11). */
export const PRECIO_MINIMO_COTIZABLE = 1;

export const ORIGEN_MANUAL = "manual";

export const NOT_EDITABLE_MESSAGE = "Only quotes in review can be edited";
export const NOT_QUOTABLE_MESSAGE =
  "Only an active product with a sale price above 1 can be quoted";

type CustomFields = Record<string, unknown>;

export type Observacion = { texto: string; por: string; en: string };

export type LineFields = {
  zona: string | null;
  alcance: string | null;
  baseMetraje: string | null;
  incluyeMotor: boolean | null;
  /** Outside the totals until it is included (COT-B17). */
  opcional?: boolean;
  observaciones: Observacion[];
  origen: string | null;
  marca: string | null;
  modelo: string | null;
};

const asRecord = (value: unknown): CustomFields =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as CustomFields)
    : {};

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

function isObservacion(value: unknown): value is Observacion {
  const o = asRecord(value);
  return (
    typeof o.texto === "string" &&
    typeof o.por === "string" &&
    typeof o.en === "string"
  );
}

/** What a line shows; anything missing reads null (rendered «—»), never 0. */
export function readLineFields(customFields: unknown): LineFields {
  const cf = asRecord(customFields);
  return {
    zona: asText(cf.zona),
    alcance: asText(cf.alcance),
    baseMetraje: asText(cf.baseMetraje),
    incluyeMotor: typeof cf.incluyeMotor === "boolean" ? cf.incluyeMotor : null,
    opcional: cf.opcional === true ? true : undefined,
    observaciones: Array.isArray(cf.observaciones)
      ? cf.observaciones.filter(isObservacion)
      : [],
    origen: asText(cf.origen),
    marca: asText(cf.marca),
    modelo: asText(cf.modelo)
  };
}

export type LineFieldsEdit = {
  zona?: string | null;
  alcance?: string | null;
  baseMetraje?: string | null;
  incluyeMotor?: boolean;
  opcional?: boolean;
  /** One new observación; the list only grows. */
  observacion?: string;
};

export type LineFieldsPlan =
  | { ok: true; customFields: CustomFields }
  | { ok: false; reason: string };

const TEXT_FIELDS = ["zona", "alcance", "baseMetraje"] as const;

/** The custom fields a line edit leaves; the observaciones list is append-only. */
export function planLineFields(input: {
  current: unknown;
  edit: LineFieldsEdit;
  by: string;
  at: string;
}): LineFieldsPlan {
  const { edit } = input;
  const next: CustomFields = { ...asRecord(input.current) };
  let changed = false;

  for (const field of TEXT_FIELDS) {
    const value = edit[field];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string") {
      return { ok: false, reason: `${field} must be text` };
    }
    next[field] = value === null ? null : value.trim() || null;
    changed = true;
  }

  if (edit.incluyeMotor !== undefined) {
    if (typeof edit.incluyeMotor !== "boolean") {
      return { ok: false, reason: "incluyeMotor must be true or false" };
    }
    next.incluyeMotor = edit.incluyeMotor;
    changed = true;
  }

  if (edit.opcional !== undefined) {
    if (typeof edit.opcional !== "boolean") {
      return { ok: false, reason: "opcional must be true or false" };
    }
    next.opcional = edit.opcional;
    changed = true;
  }

  if (edit.observacion !== undefined) {
    const texto =
      typeof edit.observacion === "string" ? edit.observacion.trim() : "";
    if (texto === "") {
      return { ok: false, reason: "An observation cannot be empty" };
    }
    const earlier = Array.isArray(next.observaciones) ? next.observaciones : [];
    next.observaciones = [...earlier, { texto, por: input.by, en: input.at }];
    changed = true;
  }

  return changed
    ? { ok: true, customFields: next }
    : { ok: false, reason: "Nothing to change" };
}

/** A line added by hand records its origin (COT-B2). */
export function withManualOrigen(
  customFields: Record<string, string | number | boolean>
): Record<string, string | number | boolean> {
  return { ...customFields, origen: ORIGEN_MANUAL };
}

/** Why an item cannot be quoted, or null (COT-B11). */
export function quotableRefusal(item: {
  active: boolean | null | undefined;
  unitSalePrice: number | null | undefined;
}): string | null {
  const price = item.unitSalePrice;
  return item.active === true &&
    typeof price === "number" &&
    price > PRECIO_MINIMO_COTIZABLE
    ? null
    : NOT_QUOTABLE_MESSAGE;
}

/** Why a partida edit is refused: a quote not in review, or a replaced revision. */
export function lineEditRefusal(quote: {
  status: string;
  revisionId: number;
  revisionIds: readonly number[];
}): string | null {
  if (!EDITABLE_STATUSES.includes(quote.status)) return NOT_EDITABLE_MESSAGE;
  return revisionRefusal("partida", quote);
}
