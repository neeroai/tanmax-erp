// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useIsSubmitting, ValidatedForm } from "@carbon/form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useId } from "react";
import { Boolean, Input, Submit } from "~/components/Form";
import { path } from "~/utils/path";
import { saeOrderMappingValidator } from "../../service.visits";
import { useSubmissionGuard } from "./useSubmissionGuard";
import { useVisitAction } from "./useVisitAction";

/** The folio is a reconciled identity, not an indication of sync health. */
export function SaeOrderMapping({
  orderId,
  folio
}: {
  orderId: string;
  folio: string | null;
}) {
  const { t } = useLingui();
  const formId = useId();
  const validating = useIsSubmitting(formId);
  const { fetcher, refusal, isSubmitting } = useVisitAction();
  const guard = useSubmissionGuard(validating, isSubmitting);
  const busy = validating || isSubmitting || guard.guarded;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t({ message: "SAE order", context: "visit" })}</CardTitle>
        <CardDescription>
          {t({
            message:
              "Verify the folio against the source before linking it to this order.",
            context: "visit"
          })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {folio ? (
          <p>
            {t({ message: "Linked folio", context: "visit" })}:{" "}
            <strong>{folio}</strong>
          </p>
        ) : (
          <ValidatedForm
            id={formId}
            validator={saeOrderMappingValidator}
            method="post"
            action={`${path.to.salesOrder(orderId)}/sae-mapping`}
            fetcher={fetcher}
            isReadOnly={busy}
            onSubmitCapture={guard.begin}
            defaultValues={{ folio: "", verified: false }}
            className="flex flex-col gap-3"
          >
            <Input
              name="folio"
              label={t({ message: "SAE folio", context: "visit" })}
            />
            <Boolean
              name="verified"
              label={t({
                message: "I verified this folio belongs to this order",
                context: "visit"
              })}
            />
            <p className="text-sm text-muted-foreground">
              {t({
                message: "This link cannot be reassigned here after saving.",
                context: "visit"
              })}
            </p>
            {refusal ? (
              <p role="alert" className="text-sm text-destructive">
                {refusal}
              </p>
            ) : null}
            <Submit isDisabled={busy}>
              {t({ message: "Link folio", context: "visit" })}
            </Submit>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}
