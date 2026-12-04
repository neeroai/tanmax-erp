// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Combobox,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { DEFAULT_CURRENCY_DECIMALS, formatMoney } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import { LuPlus, LuTrash } from "react-icons/lu";
import { useItems } from "~/stores";
import { path } from "~/utils/path";
import { MAX_KIT_ITEMS, type OrderEdit } from "../../orders.tanmax.edicion";
import { orderRefusal } from "../../orders.tanmax.reglas";
import { OrderConfirm } from "./OrderConfirm";
import { useOrderAction } from "./useOrderAction";
import { useOrderRecord } from "./useOrderRecord";

export type EditorRow = {
  id: string;
  itemId: string | null;
  clave: string;
  descripcion: string;
  cantidad: number;
  /** The list price; null when unknown, shown «—». */
  precio: number | null;
  desc: number;
  importe: number | null;
};

const usd = (n: number | null) =>
  n === null ? "—" : formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

/** The one line shown instead of the editor when the lines cannot change. */
export function OrderEditNotice() {
  const { t } = useLingui();
  const { editBlock } = useOrderRecord();
  if (!editBlock) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {t(
        editBlock === "frozen"
          ? orderRefusal.ORDER_FROZEN
          : orderRefusal.ORDER_NOT_EDITABLE
      )}
    </p>
  );
}

/**
 * Edits the lines of an order that is still editable. Prices are read only; every
 * change is one post that carries the version this screen read.
 */
export function OrderLinesEditor({ rows }: { rows: EditorRow[] }) {
  const { t } = useLingui();
  const { orderId, version, salesOrder } = useOrderRecord();
  const [items] = useItems();
  const { fetcher, busy, refusal, refusals } = useOrderAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<EditorRow | null>(null);

  const options = useMemo(
    () =>
      items
        .filter((item) => item.active)
        .map((item) => ({
          value: item.id,
          label: item.readableIdWithRevision,
          helper: item.name
        })),
    [items]
  );

  const post = (edit: OrderEdit) =>
    fetcher.submit(
      { version: String(version), edit: JSON.stringify(edit) },
      { method: "post", action: path.to.salesOrderEdit(orderId) }
    );

  const number = (value: string) =>
    value.trim() === "" ? Number.NaN : Number(value);

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between border-b bg-transparent">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle>
            {t({ message: "Line items", context: "order" })}
          </CardTitle>
          <CardDescription>
            {t({
              message: "Prices come from the catalogue and are read only.",
              context: "order"
            })}
          </CardDescription>
        </div>
        <CardAction className="p-0 pr-0">
          <Button
            variant="secondary"
            leftIcon={<LuPlus />}
            isDisabled={busy}
            onClick={() => setAdding(true)}
          >
            {t({ message: "Add products", context: "order" })}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4 pt-4">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="order-delivery-date"
              className="text-xs font-medium text-muted-foreground"
            >
              {t({ message: "Delivery date", context: "order" })}
            </label>
            <Input
              id="order-delivery-date"
              type="date"
              className="w-48"
              disabled={busy}
              defaultValue={(salesOrder.receiptPromisedDate ?? "").slice(0, 10)}
              key={`date-${version}-${refusals}`}
              onBlur={(event) => {
                const next = event.target.value || null;
                const current =
                  (salesOrder.receiptPromisedDate ?? "").slice(0, 10) || null;
                if (next !== current)
                  post({ operation: "setDeliveryDate", date: next });
              }}
            />
          </div>
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Quantity", context: "order" })}
                  </th>
                  <th className="w-full py-2 pr-2 font-medium">
                    {t({ message: "Product", context: "order" })}
                  </th>
                  <th className="py-2 pr-2 text-right font-medium">
                    {t({ message: "Unit price", context: "order" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Discount %", context: "order" })}
                  </th>
                  <th className="py-2 pr-2 text-right font-medium">
                    {t({ message: "Amount", context: "order" })}
                  </th>
                  <th className="py-2">
                    <span className="sr-only">
                      {t({ message: "Remove", context: "order" })}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={`${row.id}-${version}-${refusals}`}
                    className="border-b last:border-0"
                  >
                    <td className="py-2 pr-2">
                      <Input
                        type="number"
                        min={0}
                        step="any"
                        className="w-24"
                        disabled={busy}
                        defaultValue={row.cantidad}
                        aria-label={t({
                          message: "Quantity",
                          context: "order"
                        })}
                        onBlur={(event) => {
                          const quantity = number(event.target.value);
                          if (quantity !== row.cantidad) {
                            post({
                              operation: "setQuantity",
                              lineId: row.id,
                              quantity
                            });
                          }
                        }}
                      />
                    </td>
                    <td className="min-w-[220px] py-2 pr-2">
                      <Combobox
                        options={options}
                        value={row.itemId ?? undefined}
                        isReadOnly={busy}
                        placeholder={row.descripcion}
                        onChange={(itemId) => {
                          if (itemId && itemId !== row.itemId) {
                            post({
                              operation: "setItem",
                              lineId: row.id,
                              itemId
                            });
                          }
                        }}
                      />
                      <div className="truncate text-xs text-muted-foreground">
                        {row.descripcion}
                      </div>
                    </td>
                    <td className="py-2 pr-2 text-right">{usd(row.precio)}</td>
                    <td className="py-2 pr-2">
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        step="any"
                        className="w-24"
                        disabled={busy || row.precio === null}
                        defaultValue={row.desc}
                        aria-label={t({
                          message: "Discount %",
                          context: "order"
                        })}
                        onBlur={(event) => {
                          const discount = number(event.target.value);
                          if (discount !== row.desc) {
                            post({
                              operation: "setDiscount",
                              lineId: row.id,
                              discount
                            });
                          }
                        }}
                      />
                    </td>
                    <td className="py-2 pr-2 text-right font-bold">
                      {usd(row.importe)}
                    </td>
                    <td className="py-2">
                      <Button
                        variant="ghost"
                        isIcon
                        isDisabled={busy}
                        aria-label={t({ message: "Remove", context: "order" })}
                        leftIcon={<LuTrash />}
                        onClick={() => setRemoving(row)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>
      <AddProductsDialog
        open={adding}
        options={options}
        onClose={() => setAdding(false)}
        onAdd={(list) => {
          setAdding(false);
          post({ operation: "add", items: list });
        }}
      />
      {removing ? (
        <OrderConfirm
          destructive
          title={t({ message: "Remove line", context: "order" })}
          text={t({
            message:
              "The line leaves the order. The change stays in the edit history.",
            context: "order"
          })}
          confirmText={t({ message: "Remove", context: "order" })}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const lineId = removing.id;
            setRemoving(null);
            post({ operation: "remove", lineId });
          }}
        />
      ) : null}
    </Card>
  );
}

/** One to eight products with their quantities, added in one edit. */
function AddProductsDialog({
  open,
  options,
  onAdd,
  onClose
}: {
  open: boolean;
  options: { value: string; label: string; helper: string }[];
  onAdd: (items: { itemId: string; quantity: number }[]) => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <AddProductsForm options={options} onAdd={onAdd} onClose={onClose} />
      </ModalContent>
    </Modal>
  );
}

// Mounted only while the dialog is open, so each opening starts clean.
function AddProductsForm({
  options,
  onAdd,
  onClose
}: {
  options: { value: string; label: string; helper: string }[];
  onAdd: (items: { itemId: string; quantity: number }[]) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [picked, setPicked] = useState<{ itemId: string; quantity: string }[]>(
    []
  );
  const quantities = picked.map((entry) => Number(entry.quantity));
  const valid =
    picked.length >= 1 &&
    picked.length <= MAX_KIT_ITEMS &&
    quantities.every((quantity) => Number.isFinite(quantity) && quantity > 0);
  const nameOf = (itemId: string) =>
    options.find((option) => option.value === itemId);

  return (
    <>
      <ModalHeader>
        <ModalTitle>
          {t({ message: "Add products", context: "order" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div className="flex min-w-0 flex-col gap-3">
          {picked.length < MAX_KIT_ITEMS ? (
            <Combobox
              options={options.filter(
                (option) => !picked.some((p) => p.itemId === option.value)
              )}
              placeholder={t({
                message: "Search a product",
                context: "order"
              })}
              onChange={(itemId) => {
                if (itemId) {
                  setPicked((list) => [...list, { itemId, quantity: "1" }]);
                }
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t({
                message: "Up to 8 products at a time",
                context: "order"
              })}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {picked.map((entry, index) => (
              <li
                key={entry.itemId}
                className="flex min-w-0 items-center gap-2"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {nameOf(entry.itemId)?.label}
                  <span className="text-muted-foreground">
                    {" · "}
                    {nameOf(entry.itemId)?.helper}
                  </span>
                </span>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  className="w-24"
                  value={entry.quantity}
                  aria-label={t({ message: "Quantity", context: "order" })}
                  onChange={(event) =>
                    setPicked((list) =>
                      list.map((e, i) =>
                        i === index ? { ...e, quantity: event.target.value } : e
                      )
                    )
                  }
                />
                <Button
                  variant="ghost"
                  isIcon
                  aria-label={t({ message: "Remove", context: "order" })}
                  leftIcon={<LuTrash />}
                  onClick={() =>
                    setPicked((list) => list.filter((_, i) => i !== index))
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" size="lg" onClick={onClose}>
          {t({ message: "Cancel", context: "order" })}
        </Button>
        <Button
          size="lg"
          isDisabled={!valid}
          onClick={() =>
            onAdd(
              picked.map((entry) => ({
                itemId: entry.itemId,
                quantity: Number(entry.quantity)
              }))
            )
          }
        >
          {t({ message: "Add products", context: "order" })}
        </Button>
      </ModalFooter>
    </>
  );
}
