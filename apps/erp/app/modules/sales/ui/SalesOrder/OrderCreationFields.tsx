// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";
import { DatePicker, Input, Select } from "~/components/Form";
import { path } from "~/utils/path";
import { orderTipoLabel } from "../../orders.tanmax";
import { ORDER_TYPES } from "../../orders.tanmax.reglas";

type Bases = {
  bases: { id: string; salesOrderId: string; proyecto: string | null }[];
};

/**
 * What a new order asks for: project, close and delivery dates, type and, for a
 * production order, the base order it is drawn from. Lives inside a form whose
 * validator carries these fields; errors show next to each field.
 */
export default function OrderCreationFields({
  customerId
}: {
  customerId: string | undefined;
}) {
  const { t, i18n } = useLingui();
  const [tipo, setTipo] = useState<string>("unico");
  const fetcher = useFetcher<Bases>();
  const load = fetcher.load;

  useEffect(() => {
    if (tipo === "produccion" && customerId) {
      load(path.to.salesOrderBases(customerId));
    }
  }, [tipo, customerId, load]);

  const tipoOptions = useMemo(
    () =>
      ORDER_TYPES.map((value) => ({
        value,
        label: i18n._(orderTipoLabel[value])
      })),
    [i18n]
  );
  const baseOptions = useMemo(
    () =>
      (fetcher.data?.bases ?? []).map((base) => ({
        value: base.id,
        label: base.proyecto
          ? `${base.salesOrderId} · ${base.proyecto}`
          : base.salesOrderId
      })),
    [fetcher.data]
  );

  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
      <Input
        name="proyecto"
        label={t({ message: "Project", context: "order" })}
        isRequired
      />
      <Select
        name="tipo"
        label={t({ message: "Type", context: "order" })}
        options={tipoOptions}
        onChange={(option) => setTipo(option?.value ?? "unico")}
      />
      <DatePicker
        name="closeDate"
        label={t({ message: "Close date", context: "order" })}
        isRequired
      />
      <DatePicker
        name="deliveryDate"
        label={t({ message: "Delivery date", context: "order" })}
      />
      {tipo === "produccion" ? (
        <div className="min-w-0 md:col-span-2">
          <Select
            name="baseOrderId"
            label={t({ message: "Base order", context: "order" })}
            options={baseOptions}
            placeholder={t({
              message: "Select the base order",
              context: "order"
            })}
            isRequired
            isReadOnly={fetcher.state !== "idle"}
            emptyMessage={t({
              message: "This customer has no base orders",
              context: "order"
            })}
          />
        </div>
      ) : null}
    </div>
  );
}
