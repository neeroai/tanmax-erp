// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { validationError, validator } from "@carbon/form";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import type { ActionFunctionArgs } from "react-router";
import { NewRecordPage } from "~/components/NewRecordPage";
import { useUrlParams } from "~/hooks";
import {
  newQuoteFields,
  newQuoteValidator
} from "~/modules/sales/quotes.tanmax.alta";
import { getCustomerCity, insertQuote } from "~/modules/sales/sales.service";
import NewQuoteForm from "~/modules/sales/ui/Quotes/NewQuoteForm";
import { requireCompanyRecord } from "~/modules/shared/shared.service";
import type { Handle } from "~/utils/handle";
import { newRecordMeta } from "~/utils/meta";
import { path } from "~/utils/path";

export const meta = newRecordMeta("Quote");

export const handle: Handle = {
  breadcrumb: msg`Quotes`,
  to: path.to.quotes
};

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, companyGroupId, userId } = await authorize(
    request,
    { "sales.quotes": "Create" },
    { bypassRls: true }
  );

  const validation = await validator(newQuoteValidator).validate(
    await request.formData()
  );
  if (validation.error) {
    return validationError(validation.error);
  }
  const form = validation.data;

  // `client` is the service role (bypassRls): insertQuote copies the customer's
  // payment and shipping terms, so the customer must belong to this company.
  await requireCompanyRecord(client, "customer", companyId, {
    id: form.customerId
  });

  const city = form.ciudad
    ? { data: null, error: null }
    : await getCustomerCity(client, companyId, form.customerId);
  if (city.error) {
    throw redirect(
      path.to.newQuote,
      await flash(request, error(city.error, "Failed to load the customer"))
    );
  }

  const result = await insertQuote(client, {
    customerId: form.customerId,
    // Tanmax quotes in USD only.
    currencyCode: "USD",
    // The 15 days of validity start when it is approved (PED-I3).
    salesPersonId: userId,
    companyId,
    companyGroupId,
    createdBy: userId,
    customFields: newQuoteFields(form, city.data)
  });

  if (result.error || !result.data) {
    throw redirect(
      path.to.quotes,
      await flash(request, error(result.error, "Failed to insert quote"))
    );
  }

  throw redirect(path.to.quoteDetails(result.data.id));
}

export default function QuoteNewRoute() {
  const [params] = useUrlParams();
  return (
    <NewRecordPage>
      <NewQuoteForm customerId={params.get("customerId") ?? ""} />
    </NewRecordPage>
  );
}
