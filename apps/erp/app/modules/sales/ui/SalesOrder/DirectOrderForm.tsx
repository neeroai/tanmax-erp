// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Combobox,
  IconButton,
  NumberField,
  NumberInput,
  VStack
} from "@carbon/react";
import { DEFAULT_CURRENCY_DECIMALS, formatMoney } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useMemo, useRef, useState } from "react";
import { LuPlus, LuTrash } from "react-icons/lu";
import { useActionData } from "react-router";
import { Customer, Hidden, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { useItems } from "~/stores";
import { orderPartidaImporte } from "../../orders.tanmax";
import {
  directItems,
  directMoney,
  directOrderValidator
} from "../../orders.tanmax.alta";
import type { DirectRow } from "../../orders.tanmax.alta";
import { orderRefusal, orderRefusalCode } from "../../orders.tanmax.reglas";
import OrderCreationFields from "./OrderCreationFields";

// The same formatter as the order details page.
const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);
const EMPTY = "—";

type DirectOrderActionData = { orderRefusal?: string; missing?: boolean };

/**
 * A sales order without a quote: the customer, what the order asks for and its
 * partidas. Prices come from the catalogue and are only shown; the service
 * prices the order again when it is created.
 */
export default function DirectOrderForm({
  customerId: initialCustomerId,
  quotableItemIds,
  prices
}: {
  customerId: string;
  quotableItemIds: string[];
  prices: Record<string, number>;
}) {
  const { t, i18n } = useLingui();
  const permissions = usePermissions();
  const [items] = useItems();
  const actionData = useActionData() as DirectOrderActionData | undefined;
  const [customerId, setCustomerId] = useState<string | undefined>(
    initialCustomerId || undefined
  );
  const nextKey = useRef(1);
  const [rows, setRows] = useState<DirectRow[]>([
    { key: "row-0", itemId: "", quantity: 1 }
  ]);

  const options = useMemo(() => {
    const quotable = new Set(quotableItemIds);
    return items
      .filter((item) => item.active && quotable.has(item.id))
      .map((item) => ({
        value: item.id,
        label: item.readableIdWithRevision,
        helper: item.name
      }));
  }, [items, quotableItemIds]);

  const money = useMemo(() => directMoney(rows, prices), [rows, prices]);
  const refusalCode = orderRefusalCode(actionData?.orderRefusal);

  const removeLabel = (number: number) =>
    t({ message: `Remove partida ${number}`, context: "order" });
  const update = (key: string, patch: Partial<DirectRow>) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );

  return (
    <Card>
      <ValidatedForm
        method="post"
        validator={directOrderValidator}
        defaultValues={{
          customerId: initialCustomerId,
          proyecto: "",
          closeDate: "",
          deliveryDate: "",
          tipo: "unico",
          baseOrderId: ""
        }}
      >
        <CardHeader>
          <CardTitle aria-level={1}>
            {t({ message: "New order", context: "order" })}
          </CardTitle>
          <CardDescription>
            {t({
              message:
                "An order without a quote: pick the customer and the products.",
              context: "order"
            })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Hidden name="items" value={JSON.stringify(directItems(rows))} />
          <VStack spacing={8} className="min-w-0">
            <div className="grid w-full min-w-0 grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
              <Customer
                autoFocus
                name="customerId"
                label={t({ message: "Customer", context: "order" })}
                onChange={(option) => setCustomerId(option?.value || undefined)}
              />
            </div>
            <OrderCreationFields customerId={customerId} />

            <div className="w-full min-w-0 space-y-3">
              <h2 className="text-sm font-medium">
                {t({ message: "Partidas", context: "order" })}
              </h2>
              {rows.map((row, index) => {
                const price = row.itemId ? (prices[row.itemId] ?? null) : null;
                const amount =
                  price === null
                    ? null
                    : orderPartidaImporte({
                        cantidad: row.quantity,
                        precio: price,
                        desc: 0
                      });
                return (
                  <div
                    key={row.key}
                    className="grid min-w-0 grid-cols-2 items-end gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_7rem_2.75rem]"
                  >
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <Combobox
                        size="lg"
                        options={options}
                        value={row.itemId}
                        placeholder={t({
                          message: "Search a product",
                          context: "order"
                        })}
                        onChange={(itemId) => update(row.key, { itemId })}
                      />
                    </div>
                    <NumberField
                      aria-label={t({ message: "Quantity", context: "order" })}
                      minValue={0}
                      value={row.quantity}
                      onChange={(quantity) => update(row.key, { quantity })}
                      className="min-w-0"
                    >
                      <NumberInput size="lg" />
                    </NumberField>
                    <div className="min-w-0 text-right text-sm">
                      <span className="block text-xs text-muted-foreground">
                        {t({ message: "Unit price", context: "order" })}
                      </span>
                      {price === null ? EMPTY : usd(price)}
                    </div>
                    <div className="col-span-1 min-w-0 text-right text-sm sm:col-span-1">
                      <span className="block text-xs text-muted-foreground">
                        {t({ message: "Amount", context: "order" })}
                      </span>
                      {amount === null ? EMPTY : usd(amount)}
                    </div>
                    <IconButton
                      aria-label={removeLabel(index + 1)}
                      className="h-11 w-11"
                      variant="ghost"
                      icon={<LuTrash />}
                      isDisabled={rows.length === 1}
                      onClick={() =>
                        setRows((current) =>
                          current.filter((r) => r.key !== row.key)
                        )
                      }
                    />
                  </div>
                );
              })}
              <Button
                type="button"
                variant="secondary"
                size="lg"
                leftIcon={<LuPlus />}
                onClick={() =>
                  setRows((current) => [
                    ...current,
                    {
                      key: `row-${nextKey.current++}`,
                      itemId: "",
                      quantity: 1
                    }
                  ])
                }
              >
                {t({ message: "Add partida", context: "order" })}
              </Button>
            </div>

            <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1 text-sm">
              <dt>{t({ message: "Subtotal", context: "order" })}</dt>
              <dd className="text-right">{usd(money.subtotal)}</dd>
              <dt>{t({ message: "VAT", context: "order" })}</dt>
              <dd className="text-right">{usd(money.iva)}</dd>
              <dt className="font-medium">
                {t({ message: "Total", context: "order" })}
              </dt>
              <dd className="text-right font-medium">{usd(money.total)}</dd>
            </dl>
            {money.unpriced > 0 ? (
              <p className="text-sm text-muted-foreground">
                {t({
                  message: "Products without a price add nothing to the total",
                  context: "order"
                })}
              </p>
            ) : null}
            {actionData?.missing ? (
              <p role="alert" className="text-sm text-destructive">
                {t({
                  message: "Add at least one product with a quantity",
                  context: "order"
                })}
              </p>
            ) : null}
            {actionData?.orderRefusal ? (
              <p role="alert" className="text-sm text-destructive">
                {refusalCode
                  ? i18n._(orderRefusal[refusalCode])
                  : t({
                      message: "The order could not be created",
                      context: "order"
                    })}
              </p>
            ) : null}
          </VStack>
        </CardContent>
        <CardFooter sticky>
          <Submit
            isDisabled={!permissions.has({ "sales.salesOrders": "Create" })}
          >
            {t({ message: "Create order", context: "order" })}
          </Submit>
        </CardFooter>
      </ValidatedForm>
    </Card>
  );
}
