// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import type { LineFieldsEdit } from "~/modules/sales/quotes.tanmax.campos";

const fail = (error: string, status: number) =>
  data({ ok: false as const, error }, { status });

const text = (value: FormDataEntryValue | null) =>
  typeof value === "string" ? value : undefined;

/**
 * The partida's second description level (zona, alcance, base de metraje,
 * incluye motor) and one new observación. Only the fields posted change; the
 * service refuses a quote that is not in review or a replaced revision.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "sales.quotes": "Edit" });

  const { quoteId, lineId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");
  if (!lineId) throw new Error("Could not find lineId");

  const form = await request.formData();
  const edit: LineFieldsEdit = {
    zona: text(form.get("zona")),
    alcance: text(form.get("alcance")),
    baseMetraje: text(form.get("baseMetraje")),
    observacion: text(form.get("observacion"))
  };
  const incluyeMotor = text(form.get("incluyeMotor"));
  if (incluyeMotor !== undefined) {
    if (incluyeMotor !== "true" && incluyeMotor !== "false") {
      return fail("incluyeMotor must be true or false", 400);
    }
    edit.incluyeMotor = incluyeMotor === "true";
  }

  const opcional = text(form.get("opcional"));
  if (opcional !== undefined) {
    if (opcional !== "true" && opcional !== "false") {
      return fail("opcional must be true or false", 400);
    }
    edit.opcional = opcional === "true";
  }

  const result = await api.sales.updateQuoteLineFields({
    quoteId,
    lineId,
    ...edit
  });
  if (result.error) return fail(result.error.message, 400);
  return { ok: true as const };
}
