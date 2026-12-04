// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { validator } from "@carbon/form";
import { getPreferenceHeaders, redirect } from "@carbon/utils";
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { zfd } from "zod-form-data";
import {
  orderFromForm,
  quoteConvertValidator
} from "~/modules/sales/orders.tanmax.alta";
import { orderRefusalCode } from "~/modules/sales/orders.tanmax.reglas";
import { selectedLinesValidator } from "~/modules/sales/sales.models";
import { path } from "~/utils/path";

// The drawer posts the chosen lines as JSON beside the email choices.
const convertForm = quoteConvertValidator.safeExtend({
  selectedLines: zfd.json(selectedLinesValidator),
  poNumber: zfd.text(z.string().optional())
});

export async function action(args: ActionFunctionArgs) {
  const input = await validator(convertForm).request(args, {
    params: ["quoteId"]
  });
  if ("invalid" in input) return input.invalid;
  const { quoteId } = input.params;
  const {
    poNumber,
    proyecto,
    closeDate,
    deliveryDate,
    tipo,
    baseOrderId,
    ...form
  } = input.data;
  const { api } = await authorize(args.request);
  const result = await api.sales.convertQuote({
    ...form,
    quoteId,
    purchaseOrderNumber: poNumber,
    order: orderFromForm({
      proyecto,
      closeDate,
      deliveryDate,
      tipo,
      baseOrderId
    }),
    acknowledged: input.formData?.get("acknowledged") === "true",
    locale: getPreferenceHeaders(args.request).locale
  });
  if (result.data && "violations" in result.data) return result.data;
  // A refused order stays in the drawer, where the refusal is read in the person's language.
  if (result.error && orderRefusalCode(result.error.message)) {
    return { orderRefusal: result.error.message };
  }
  // A failed email does not undo the conversion.
  if (result.data?.warning) {
    throw redirect(
      path.to.salesOrder(result.data.salesOrderId),
      await flash(args.request, error(null, result.data.warning))
    );
  }
  return respond(args.request, result).redirect(
    result.data
      ? path.to.salesOrder(result.data.salesOrderId)
      : path.to.quoteDetails(quoteId),
    { message: "Successfully converted quote to order" }
  );
}
