// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Customer, Input, Select, Submit, TextArea } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { newQuoteValidator } from "../../quotes.tanmax.alta";

/** A quote without a drawing: the minimum questions (COT-F7). */
export default function NewQuoteForm({ customerId }: { customerId: string }) {
  const { t } = useLingui();
  const permissions = usePermissions();

  return (
    <Card>
      <ValidatedForm
        method="post"
        validator={newQuoteValidator}
        defaultValues={{
          customerId,
          proyecto: "",
          alcance: "",
          ciudad: "",
          motorizacion: "no_se" as const
        }}
      >
        <CardHeader>
          <CardTitle aria-level={1}>
            {t({ message: "New quote", context: "quote" })}
          </CardTitle>
          <CardDescription>
            {t({
              message:
                "Without a drawing: you build it. Then you add the catalogue line items with the quantity you decide.",
              context: "quote"
            })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid w-full min-w-0 grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
            <Customer
              autoFocus
              name="customerId"
              label={t({ message: "Customer", context: "quote" })}
            />
            <Input
              name="proyecto"
              maxLength={160}
              label={t({ message: "Project name", context: "quote" })}
              placeholder={t({
                message: "E.g. Polanco offices, floor 12",
                context: "quote"
              })}
            />
            <div className="min-w-0 md:col-span-2">
              <TextArea
                name="alcance"
                maxLength={2000}
                label={t({ message: "Scope", context: "quote" })}
                placeholder={t({
                  message:
                    "What is quoted: products, areas, what it includes or not",
                  context: "quote"
                })}
              />
            </div>
            <Input
              name="ciudad"
              maxLength={120}
              isOptional
              label={t({ message: "City", context: "quote" })}
              placeholder={t({
                message: "The customer's city",
                context: "quote"
              })}
            />
            <Select
              name="motorizacion"
              label={t({ message: "Motorization", context: "quote" })}
              options={[
                {
                  value: "manual",
                  label: t({ message: "Manual", context: "quote" })
                },
                {
                  value: "motorizado",
                  label: t({ message: "Motorized", context: "quote" })
                },
                {
                  value: "no_se",
                  label: t({ message: "Not known yet", context: "quote" })
                }
              ]}
            />
          </div>
        </CardContent>
        <CardFooter sticky>
          <Submit isDisabled={!permissions.has({ "sales.quotes": "Create" })}>
            {t({ message: "Create quote", context: "quote" })}
          </Submit>
        </CardFooter>
      </ValidatedForm>
    </Card>
  );
}
