// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { validator } from "@carbon/form";
import type { JSONContent } from "@carbon/react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  IconButton,
  Input,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatMoney,
  formatPercent,
  formatDateTime,
  formatQuantity,
  equals,
  redirect,
  round
} from "@carbon/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  LuChevronDown,
  LuCircleDashed,
  LuCirclePlus,
  LuGripVertical,
  LuPlus,
  LuTrash2
} from "react-icons/lu";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData, useParams } from "react-router";
import { useAuditLog } from "~/components/AuditLog";
import { usePermissions, useRouteData, useUser } from "~/hooks";
import type { QuoteBlocker } from "~/modules/sales/quotes.tanmax.bloqueos";
import type { LineFields } from "~/modules/sales/quotes.tanmax.campos";
import { readLineFields } from "~/modules/sales/quotes.tanmax.campos";
import { readCopiadaDe } from "~/modules/sales/quotes.tanmax.copia";
import { readDescarte } from "~/modules/sales/quotes.tanmax.descarte";
import { EDITABLE_STATUSES } from "~/modules/sales/quotes.tanmax.estados";
import { reorder } from "~/modules/sales/quotes.tanmax.orden";
import { isCurrentRevision } from "~/modules/sales/quotes.tanmax.revisiones";
import {
  computeTotales,
  readGlobalDiscount
} from "~/modules/sales/quotes.tanmax.totales";
import { quoteValidator } from "~/modules/sales/sales.models";
import { getQuoteCopies } from "~/modules/sales/sales.service";
import type {
  Quotation,
  QuotationLine,
  QuotationPrice
} from "~/modules/sales/types";
import { OpportunityNotes } from "~/modules/sales/ui/Opportunity";
import AddPartidaDialog from "~/modules/sales/ui/Quotes/AddPartidaDialog";
import QuoteBlockers from "~/modules/sales/ui/Quotes/QuoteBlockers";
import QuoteDiscardDecision from "~/modules/sales/ui/Quotes/QuoteDiscardDecision";
import QuoteFollowUp, {
  type QuoteFollowUpEntry
} from "~/modules/sales/ui/Quotes/QuoteFollowUp";
import {
  type SaveStatus,
  SaveStatusText,
  setQuoteSaveStatus,
  useQuoteSaveStatus
} from "~/modules/sales/ui/Quotes/QuoteSaveStatus";
import { useQuoteLock } from "~/modules/sales/ui/Quotes/useQuoteLock";
import { usePeople } from "~/stores";
import { setCustomFields } from "~/utils/form";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api, client, companyId } = await authorize(request, {
    "sales.quotes": "View"
  });

  const { quoteId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");

  const quote = await api.sales.getQuote({ quoteId });
  if (quote.error) {
    throw redirect(
      path.to.quotes,
      await flash(request, error(quote.error, "Failed to load quote"))
    );
  }

  // Tanmax v1: "Solicitante" is the customer contact, the same value the panel edits.
  let solicitante: string | null = null;
  if (quote.data?.customerContactId) {
    const contact = await api.sales.getCustomerContact({
      customerContactId: quote.data.customerContactId
    });
    if (contact.error) throw new Error(contact.error.message);
    solicitante =
      [contact.data?.contact?.firstName, contact.data?.contact?.lastName]
        .filter(Boolean)
        .join(" ") || null;
  }

  // Who set each manual price, for the «editado» tooltip.
  const manual = await client
    .from("quoteLinePrice")
    .select("updatedBy")
    .eq("quoteId", quoteId)
    .eq("companyId", companyId)
    .eq("priceSource", "manual")
    .not("updatedBy", "is", null);
  if (manual.error) throw new Error(manual.error.message);
  const editorIds = [
    ...new Set((manual.data ?? []).map((r) => r.updatedBy as string))
  ];
  const editors: Record<string, string> = {};
  if (editorIds.length > 0) {
    const users = await client
      .from("user")
      .select("id, fullName")
      .in("id", editorIds);
    if (users.error) throw new Error(users.error.message);
    for (const u of users.data ?? []) editors[u.id] = u.fullName ?? "";
  }

  const copies = await getQuoteCopies(client, companyId, quoteId);
  if (copies.error) throw new Error(copies.error.message);

  return {
    solicitante,
    copies: copies.data ?? [],
    editors,
    internalNotes: (quote.data?.internalNotes ?? {}) as JSONContent,
    externalNotes: (quote.data?.externalNotes ?? {}) as JSONContent
  };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(quoteValidator).request(args, {
    params: ["quoteId"]
  });
  if ("invalid" in input) return input.invalid;
  const { quoteId } = input.params;

  const { api } = await authorize(args.request);
  const result = await api.sales.updateQuoteDetails({
    ...input.data,
    id: quoteId,
    customFields: input.formData ? setCustomFields(input.formData) : undefined
  });
  return respond(args.request, result).redirect(path.to.quote(quoteId), {
    message: "Updated quote"
  });
}

const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

type Row = {
  id: string;
  clave: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  /** null = no price row: the price is unknown, never 0 (COT-V6). */
  precio: number | null;
  desc: number;
  /** A manual price: who set it and when. */
  edited: { by: string; at: string } | null;
  /** The second description level, in the line's custom fields. */
  fields: LineFields;
};

/** "Persiana Ventex · Recámaras · 1.60 × 1.80 m × 4 pzas" → name and the rest (area · measures). */
const splitDescription = (description: string): [string, string] => {
  const at = description.indexOf(" · ");
  return at === -1
    ? [description, ""]
    : [description.slice(0, at), description.slice(at + 3)];
};

const MotorChip = () => (
  <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
    <Trans context="quote">Manual</Trans>
  </span>
);

const Dt = ({ children }: { children: ReactNode }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
);

/** A number input that saves on blur or Enter, only when the value changed. */
function PartidaField({
  field,
  quoteId,
  lineId,
  value,
  editable,
  max,
  className,
  ariaLabel,
  onStatus
}: {
  field: "cantidad" | "descuentoPct" | "unitPrice";
  quoteId: string;
  lineId: string;
  value: number | null;
  editable: boolean;
  max?: number;
  className: string;
  ariaLabel: string;
  onStatus: (status: SaveStatus) => void;
}) {
  const { t } = useLingui();
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const asText = (v: number | null) => (v === null ? "" : String(v));
  const [text, setText] = useState(asText(value));
  const [error, setError] = useState(false);

  // The stored value is the truth: follow it after every revalidation.
  useEffect(() => setText(asText(value)), [value]);

  useEffect(() => {
    if (fetcher.state !== "idle") {
      onStatus({ phase: "saving" });
    } else if (fetcher.data?.ok === true) {
      setError(false);
      onStatus({ phase: "saved", at: new Date() });
    } else if (fetcher.data?.ok === false) {
      setError(true);
      setText(asText(value));
      onStatus({ phase: "error" });
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);

  const commit = () => {
    const next = Number(text);
    if (text.trim() === "" || !Number.isFinite(next)) {
      setText(asText(value));
      return;
    }
    if (value !== null && equals(next, value)) return;
    fetcher.submit(
      { [field]: String(next) },
      { method: "post", action: path.to.quoteLinePartida(quoteId, lineId) }
    );
  };

  return (
    <div className="relative">
      <Input
        type="number"
        min={0}
        max={max}
        step="any"
        className={className}
        aria-label={ariaLabel}
        aria-invalid={error}
        placeholder={value === null ? "—" : undefined}
        readOnly={!editable}
        value={text}
        onChange={(e) => {
          setError(false);
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {error ? (
        <span
          role="alert"
          className="absolute left-0 top-full z-10 whitespace-nowrap text-xs text-destructive"
        >
          {t({ message: "Could not save the change", context: "quote" })}
        </span>
      ) : null}
    </div>
  );
}

/** The quote's global discount percent, saved on blur (COT-B18). */
function GlobalDiscountField({
  quoteId,
  value,
  editable,
  onStatus
}: {
  quoteId: string;
  value: number;
  editable: boolean;
  onStatus: (status: SaveStatus) => void;
}) {
  const { t } = useLingui();
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  useEffect(() => {
    if (fetcher.state !== "idle") onStatus({ phase: "saving" });
    else if (fetcher.data?.ok === true)
      onStatus({ phase: "saved", at: new Date() });
    else if (fetcher.data?.ok === false) {
      setText(String(value));
      onStatus({ phase: "error" });
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);

  if (!editable) return <span>{formatPercent(value / 100, "en-US")}</span>;
  return (
    <span className="flex items-center gap-1 max-sm:hidden">
      <Input
        type="number"
        min={0}
        max={100}
        step="any"
        className="h-8 w-[88px]"
        aria-label={t({ message: "Global discount %", context: "quote" })}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const next = text.trim() === "" ? 0 : Number(text);
          if (!(next >= 0 && next <= 100)) {
            setText(String(value));
            return;
          }
          if (equals(next, value)) return;
          fetcher.submit(
            { descuentoGlobalPct: String(next) },
            { method: "post", action: path.to.quoteGlobalDiscount(quoteId) }
          );
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      %
    </span>
  );
}

/** Marks a partida as optional or includes it again (COT-B17). */
function OptionalToggle({
  quoteId,
  lineId,
  optional,
  onStatus
}: {
  quoteId: string;
  lineId: string;
  optional: boolean;
  onStatus: (status: SaveStatus) => void;
}) {
  const { t } = useLingui();
  const { post, busy } = useLineFieldsFetcher(quoteId, lineId, onStatus);
  const label = optional
    ? t({ message: "Include in the total", context: "quote" })
    : t({ message: "Mark as optional", context: "quote" });
  return (
    <IconButton
      aria-label={label}
      title={label}
      aria-pressed={optional}
      variant="ghost"
      icon={optional ? <LuCirclePlus /> : <LuCircleDashed />}
      isDisabled={busy}
      onClick={() => post({ opcional: optional ? "false" : "true" })}
    />
  );
}

function OptionalChip() {
  const { t } = useLingui();
  return (
    <span className="shrink-0 rounded-full border border-dashed px-1.5 py-0.5 text-xs text-muted-foreground">
      {t({ message: "Optional", context: "quote" })}
    </span>
  );
}

/** Posts one change to the partida's second level; the stored value is the truth after revalidation. */
function useLineFieldsFetcher(
  quoteId: string,
  lineId: string,
  onStatus: (status: SaveStatus) => void
) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  useEffect(() => {
    if (fetcher.state !== "idle") onStatus({ phase: "saving" });
    else if (fetcher.data?.ok === true)
      onStatus({ phase: "saved", at: new Date() });
    else if (fetcher.data?.ok === false) onStatus({ phase: "error" });
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);
  const post = (values: Record<string, string>) =>
    fetcher.submit(values, {
      method: "post",
      action: path.to.quoteLinePartidaFields(quoteId, lineId)
    });
  return { post, busy: fetcher.state !== "idle" };
}

/** A text field of the second level: saves on blur, only when it changed. */
function LineTextField({
  field,
  label,
  quoteId,
  lineId,
  value,
  onStatus
}: {
  field: "zona" | "alcance" | "baseMetraje";
  label: string;
  quoteId: string;
  lineId: string;
  value: string | null;
  onStatus: (status: SaveStatus) => void;
}) {
  const { post } = useLineFieldsFetcher(quoteId, lineId, onStatus);
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  return (
    <Input
      className="h-7 text-xs"
      aria-label={label}
      placeholder={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text.trim() !== (value ?? "")) post({ [field]: text });
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** Zona, alcance, base de metraje and «incluye motor», under the product (COT-B10). */
function PartidaSecondLevel({
  quoteId,
  lineId,
  fields,
  editable,
  onStatus
}: {
  quoteId: string;
  lineId: string;
  fields: LineFields;
  editable: boolean;
  onStatus: (status: SaveStatus) => void;
}) {
  const { t } = useLingui();
  const { post, busy } = useLineFieldsFetcher(quoteId, lineId, onStatus);
  const labels = {
    zona: t({ message: "Zone", context: "quote" }),
    alcance: t({ message: "Scope", context: "quote" }),
    baseMetraje: t({ message: "Footage basis", context: "quote" })
  };
  if (!editable) {
    const filled = [
      fields.zona,
      fields.alcance,
      fields.baseMetraje,
      fields.incluyeMotor === true
        ? t({ message: "Includes motor", context: "quote" })
        : null
    ].filter(Boolean);
    return filled.length > 0 ? (
      <span className="truncate text-xs text-muted-foreground">
        {filled.join(" · ")}
      </span>
    ) : null;
  }
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
      <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
        {(["zona", "alcance", "baseMetraje"] as const).map((field) => (
          <LineTextField
            key={field}
            field={field}
            label={labels[field]}
            quoteId={quoteId}
            lineId={lineId}
            value={fields[field]}
            onStatus={onStatus}
          />
        ))}
      </div>
      <label className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={fields.incluyeMotor === true}
          disabled={busy}
          onChange={(e) => post({ incluyeMotor: String(e.target.checked) })}
        />
        {t({ message: "Includes motor", context: "quote" })}
      </label>
    </div>
  );
}

/** The observaciones of a partida: an append-only list; its empty control is only «+» (COT-A10). */
function ObservacionesCell({
  quoteId,
  lineId,
  fields,
  editable,
  names,
  onStatus
}: {
  quoteId: string;
  lineId: string;
  fields: LineFields;
  editable: boolean;
  names: Record<string, string>;
  onStatus: (status: SaveStatus) => void;
}) {
  const { t } = useLingui();
  const { post, busy } = useLineFieldsFetcher(quoteId, lineId, onStatus);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const done = () => {
    setAdding(false);
    setDraft("");
  };
  const add = () => {
    if (draft.trim() !== "") post({ observacion: draft });
    done();
  };
  return (
    <div
      className={cn(
        "flex flex-col gap-1 text-xs",
        (adding || fields.observaciones.length > 0) && "min-w-[140px]"
      )}
    >
      {fields.observaciones.length === 0 && !editable ? <span>—</span> : null}
      {fields.observaciones.map((o, i) => (
        <span
          key={i}
          title={`${names[o.por] ?? ""} · ${formatDateTime(o.en, "es-MX")}`}
        >
          {o.texto}
        </span>
      ))}
      {editable ? (
        adding ? (
          <Input
            autoFocus
            className="h-7 text-xs"
            aria-label={t({ message: "Observation", context: "quote" })}
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") done();
            }}
          />
        ) : (
          <IconButton
            aria-label={t({ message: "Add observation", context: "quote" })}
            variant="ghost"
            size="sm"
            icon={<LuPlus />}
            onClick={() => setAdding(true)}
          />
        )
      ) : null}
    </div>
  );
}

export default function QuoteDetailsRoute() {
  const { t } = useLingui();
  const { solicitante, copies, editors, internalNotes, externalNotes } =
    useLoaderData<typeof loader>();
  const { quoteId } = useParams();
  if (!quoteId) throw new Error("Could not find quoteId");

  const quoteData = useRouteData<{
    quote: Quotation;
    lines: QuotationLine[];
    prices: QuotationPrice[];
    customer: { name: string | null; taxId?: string | null } | null;
    resolvedTax?: { taxPercent: number; taxCodeId?: string | null } | null;
    blockers?: QuoteBlocker[];
    revisionIds?: number[];
    followUps?: QuoteFollowUpEntry[];
    discards?: { id: string; status: string; requestNotes: string | null }[];
    discardApprover?: boolean;
  }>(path.to.quote(quoteId));

  if (!quoteData) throw new Error("Could not find quote data");

  const { quote, lines, prices, customer } = quoteData;
  const blockers = quoteData.blockers ?? [];
  const [people] = usePeople();
  const names = useMemo(
    () => Object.fromEntries(people.map((p) => [p.id, p.name])),
    [people]
  );
  const { company } = useUser();
  const { trigger: historyTrigger, drawer: historyDrawer } = useAuditLog({
    entityType: "salesQuote",
    entityId: quoteId,
    companyId: company.id,
    variant: "card-action",
    triggerLabel: t({ message: "View shipments and events", context: "quote" }),
    drawerTitle: t({ message: "Quote log", context: "quote" })
  });
  const descarte = readDescarte(quote.customFields, quote.status ?? "");
  const custom = (quote.customFields ?? {}) as Record<string, unknown>;
  // Tanmax v1: only a quote in review (Draft) accepts edits; a sent quote is immutable and changes through «Emitir revisión» (COT-D6, COT-D10; Carbon isQuoteLocked agrees).
  const inReview = EDITABLE_STATUSES.includes(quote.status ?? "");
  const permissions = usePermissions();
  const mayEdit = permissions.has({ "sales.quotes": "Edit" });
  // COT-A5: one person edits at a time; whoever has no edit access only reads.
  const heldBy = useQuoteLock(quoteId, inReview && mayEdit);
  const editable = inReview && mayEdit && heldBy === null;

  const holderName =
    (heldBy && names[heldBy]) ||
    t({ message: "Another person", context: "quote" });

  // Rows come straight from the route data: a save revalidates it, so the
  // totals below always reflect what is stored.
  const rows = useMemo<Row[]>(
    () =>
      lines.map((line) => {
        const price = prices.find((p) => p.quoteLineId === line.id);
        return {
          id: line.id!,
          clave: line.itemReadableId ?? "",
          descripcion: line.description ?? "",
          unidad: line.unitOfMeasureCode ?? "EA",
          cantidad: line.quantity?.[0] ?? 0,
          precio: price ? Number(price.unitPrice) : null,
          desc: round((price?.discountPercent ?? 0) * 100, 3),
          edited:
            price?.priceSource === "manual" && price.updatedBy
              ? {
                  by: editors[price.updatedBy] ?? "",
                  at: price.updatedAt ?? ""
                }
              : null,
          fields: readLineFields(line.customFields)
        };
      }),
    [lines, prices, editors]
  );

  const saveStatus = useQuoteSaveStatus();
  const deleteFetcher = useFetcher();
  const removeRow = (row: Row) => {
    if (
      !window.confirm(
        t({ message: "Delete this line item?", context: "quote" })
      )
    )
      return;
    deleteFetcher.submit(null, {
      method: "post",
      action: path.to.deleteQuoteLine(quoteId, row.id)
    });
  };

  const copiadaDe = readCopiadaDe(quote.customFields);

  // COT-B19: the order is stored and kept on the PDF.
  const orderFetcher = useFetcher();
  const [dragging, setDragging] = useState<string | null>(null);
  const moveRow = (id: string, to: number) => {
    const updates = reorder(
      rows.map((row) => row.id),
      id,
      to
    );
    if (!updates || orderFetcher.state !== "idle") return;
    orderFetcher.submit(
      { updates: JSON.stringify(updates) },
      { method: "post", action: path.to.quoteLineOrder(quoteId) }
    );
  };

  const globalPct = readGlobalDiscount(quote.customFields);
  const totals = useMemo(() => {
    const computed = computeTotales(
      rows.map((r) => ({
        cantidad: r.cantidad,
        unitPrice: r.precio,
        descuentoPct: r.desc,
        opcional: r.fields.opcional
      })),
      globalPct
    );
    const m2 = rows
      .filter((r) => r.unidad === "m2")
      .reduce((sum, r) => sum + r.cantidad, 0);
    return { ...computed, m2 };
  }, [rows, globalPct]);
  const importeOf = (index: number) => totals.lines[index]?.importe ?? null;
  const money = (n: number | null) => (n === null ? "—" : usd(n));

  const lineCount = rows.length;
  const m2Text = formatQuantity(totals.m2, "en-US");
  const shortDate = (value: string | null | undefined) =>
    value
      ? new Intl.DateTimeFormat("es-MX", {
          dateStyle: "medium",
          timeZone: "UTC"
        }).format(new Date(value))
      : "—";
  const fecha = shortDate(quote.createdAt);
  const vigenteHasta = shortDate(quote.expirationDate);

  const editedAt = (value: string) =>
    new Intl.DateTimeFormat("es-MX", {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(value));

  const precioCell = (row: Row, canEdit = editable) => (
    <div className="flex items-center justify-end gap-1">
      {row.edited ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t({ message: "edited", context: "quote" })}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {t({
              message: `Edited by ${row.edited.by} on ${editedAt(row.edited.at)}`,
              context: "quote"
            })}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {canEdit ? (
        <PartidaField
          field="unitPrice"
          quoteId={quoteId}
          lineId={row.id}
          value={row.precio}
          editable
          className="h-8 w-24 text-right"
          ariaLabel={t({ message: "Unit price", context: "quote" })}
          onStatus={setQuoteSaveStatus}
        />
      ) : (
        <span>{money(row.precio)}</span>
      )}
    </div>
  );

  const unitLabel = (row: Row) =>
    row.unidad === "m2"
      ? "m²"
      : row.cantidad === 1
        ? t({ message: "pc", context: "quote" })
        : t({ message: "pcs", context: "quote" });

  const cantidadInput = (row: Row, canEdit = editable) =>
    !canEdit ? (
      <span className="whitespace-nowrap">
        {formatQuantity(row.cantidad, "en-US")} {unitLabel(row)}
      </span>
    ) : (
      <div className="flex items-center gap-1">
        <PartidaField
          field="cantidad"
          quoteId={quoteId}
          lineId={row.id}
          value={row.cantidad}
          editable={editable}
          className="h-8 w-[88px]"
          ariaLabel={t({ message: "Quantity", context: "quote" })}
          onStatus={setQuoteSaveStatus}
        />
        <span className="text-muted-foreground">{unitLabel(row)}</span>
      </div>
    );

  const descInput = (row: Row) =>
    !editable ? (
      <span>{formatQuantity(row.desc, "en-US")}%</span>
    ) : (
      <div className="relative w-[72px]">
        <PartidaField
          field="descuentoPct"
          quoteId={quoteId}
          lineId={row.id}
          value={row.desc}
          editable={editable}
          max={100}
          className="h-8 pr-6"
          ariaLabel={t({ message: "Discount %", context: "quote" })}
          onStatus={setQuoteSaveStatus}
        />
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          %
        </span>
      </div>
    );

  return (
    <div className="flex min-h-full w-full flex-col gap-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex flex-col gap-3">
          <div>
            <div className="text-xs font-semibold tracking-widest text-muted-foreground">
              {t({ message: "QUOTE", context: "quote" })}
            </div>
            <h1 className="text-3xl font-bold">
              {(custom.proyecto as string) ||
                t({ message: "Without project", context: "quote" })}
            </h1>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-muted-foreground max-sm:hidden">
              {t({ message: "Customer", context: "quote" })}
            </dt>
            <dd className="max-sm:hidden">{customer?.name ?? ""}</dd>
            <dt className="text-muted-foreground">
              {t({ message: "Tax ID", context: "quote" })}
            </dt>
            <dd>{customer?.taxId || "—"}</dd>
            {typeof custom.ciudad === "string" && custom.ciudad ? (
              <>
                <dt className="text-muted-foreground">
                  {t({ message: "City", context: "quote" })}
                </dt>
                <dd>{custom.ciudad}</dd>
              </>
            ) : null}
            {typeof custom.alcance === "string" && custom.alcance ? (
              <>
                <dt className="text-muted-foreground">
                  {t({ message: "Scope", context: "quote" })}
                </dt>
                <dd className="max-w-prose whitespace-pre-line break-words">
                  {custom.alcance}
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">
              {t({ message: "Requester", context: "quote" })}
            </dt>
            <dd>{solicitante ?? "—"}</dd>
          </dl>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right text-sm">
          <dt className="text-muted-foreground max-sm:hidden">
            {t({ message: "Quote Number", context: "quote" })}
          </dt>
          <dd className="font-medium max-sm:hidden">{quote.quoteId}</dd>
          <dt className="text-muted-foreground">
            {t({ message: "Date", context: "quote" })}
          </dt>
          <dd className="font-medium">{fecha}</dd>
          <dt className="text-muted-foreground max-sm:hidden">
            {t({ message: "Version", context: "quote" })}
          </dt>
          <dd className="font-medium max-sm:hidden">
            {(quote.revisionId ?? 0) + 1}
          </dd>
          <dt className="text-muted-foreground">
            {t({ message: "Valid until", context: "quote" })}
          </dt>
          <dd className="font-medium">{vigenteHasta}</dd>
          <dt className="text-muted-foreground">
            {t({ message: "Currency", context: "quote" })}
          </dt>
          <dd className="font-medium">USD</dd>
        </dl>
      </div>

      {heldBy ? (
        <div
          role="status"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {t({
            message: `${holderName} is editing this quote`,
            context: "quote"
          })}
          {". "}
          {t({
            message: "You can read it; it frees up 5 minutes after they stop.",
            context: "quote"
          })}
        </div>
      ) : null}

      {quote.status === "Draft" && blockers.length > 0 ? (
        // Below 640 px the list sits above «Aprobar» in the action bar (COT-J1).
        <div className="max-sm:hidden">
          <QuoteBlockers blockers={blockers} />
        </div>
      ) : null}

      {quote.status === "Discard Requested" &&
      quoteData.discardApprover &&
      quoteData.discards?.some((row) => row.status === "Pending") ? (
        <QuoteDiscardDecision
          quoteId={quoteId}
          reason={descarte?.motivo ?? null}
        />
      ) : null}

      {descarte ? (
        // Not shown below 640 px (COT-E11).
        <Card className="max-sm:hidden">
          <CardHeader className="border-b bg-transparent">
            <CardTitle>
              {quote.status === "Cancelled"
                ? t({ message: "Discarded", context: "quote" })
                : t({ message: "Discard requested", context: "quote" })}
            </CardTitle>
            <CardDescription>
              {names[descarte.por] || "—"} ·{" "}
              {descarte.en ? formatDateTime(descarte.en, "es-MX") : "—"}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 text-sm">{descarte.motivo}</CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 border-b bg-transparent">
          <div>
            <CardTitle>
              {t({ message: "Line items", context: "quote" })}
            </CardTitle>
            <CardDescription>
              {rows.length === 1
                ? t({ message: "1 line item", context: "quote" })
                : t({ message: `${lineCount} line items`, context: "quote" })}
            </CardDescription>
          </div>
          <div className="flex flex-col items-end gap-1">
            <SaveStatusText status={saveStatus} />
            <div className="text-sm font-medium text-green-600">
              {t({ message: `✓ ${m2Text} m² of fabric`, context: "quote" })}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {/* COT-J1: below 640 px the partidas are a read-only list, no discount. */}
          <div className="flex flex-col gap-3 pt-4 sm:hidden">
            {rows.map((row, index) => (
              <div key={row.id} className="rounded-md border p-3">
                <div className="flex items-start gap-2 text-sm">
                  <span>{splitDescription(row.descripcion)[0]}</span>
                  {row.unidad === "m2" ? <MotorChip /> : null}
                  {row.fields.opcional ? <OptionalChip /> : null}
                </div>
                {splitDescription(row.descripcion)[1] ? (
                  <div className="text-xs text-muted-foreground">
                    {splitDescription(row.descripcion)[1]}
                  </div>
                ) : null}
                <div className="font-mono text-xs text-muted-foreground">
                  {row.clave}
                </div>
                <PartidaSecondLevel
                  quoteId={quoteId}
                  lineId={row.id}
                  fields={row.fields}
                  editable={false}
                  onStatus={setQuoteSaveStatus}
                />
                <div className="mt-2">
                  <ObservacionesCell
                    quoteId={quoteId}
                    lineId={row.id}
                    fields={row.fields}
                    editable={false}
                    names={names}
                    onStatus={setQuoteSaveStatus}
                  />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                  <div className="flex flex-col gap-1">
                    <Dt>{t({ message: "Quantity", context: "quote" })}</Dt>
                    {cantidadInput(row, false)}
                  </div>
                  <div className="flex flex-col gap-1">
                    <Dt>{t({ message: "Unit price", context: "quote" })}</Dt>
                    {precioCell(row, false)}
                  </div>
                  <div className="col-span-2 flex items-center justify-between border-t pt-2">
                    <Dt>{t({ message: "Amount", context: "quote" })}</Dt>
                    <span className="flex h-8 items-center justify-end font-bold">
                      {money(importeOf(index))}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2 font-medium">#</th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Quantity", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Key", context: "quote" })}
                  </th>
                  <th className="w-full py-2 pr-2 font-medium">
                    {t({ message: "Product", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Brand", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Model", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Actuation", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Observations", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 text-right font-medium">
                    {t({ message: "Unit price", context: "quote" })}
                  </th>
                  <th className="py-2 pr-2 font-medium">
                    {t({ message: "Discount %", context: "quote" })}
                  </th>
                  <th className="py-2 text-right font-medium">
                    {t({ message: "Amount", context: "quote" })}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <Fragment key={row.id}>
                    <tr
                      className={cn(
                        !editable && "border-b last:border-0",
                        row.fields.opcional && "opacity-60",
                        dragging === row.id && "bg-muted"
                      )}
                      onDragOver={(event) => {
                        if (dragging) event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragging) moveRow(dragging, index);
                        setDragging(null);
                      }}
                    >
                      <td className="py-2 pr-2 text-muted-foreground">
                        <span className="flex items-center gap-1">
                          {editable && rows.length > 1 ? (
                            <button
                              type="button"
                              draggable
                              className="cursor-grab rounded p-1 hover:bg-muted"
                              aria-label={t({
                                message:
                                  "Move line item: drag it, or use the up and down arrows",
                                context: "quote"
                              })}
                              onDragStart={(event) => {
                                event.dataTransfer.effectAllowed = "move";
                                setDragging(row.id);
                              }}
                              onDragEnd={() => setDragging(null)}
                              onKeyDown={(event) => {
                                const step =
                                  event.key === "ArrowUp"
                                    ? -1
                                    : event.key === "ArrowDown"
                                      ? 1
                                      : 0;
                                if (!step) return;
                                event.preventDefault();
                                moveRow(row.id, index + step);
                              }}
                            >
                              <LuGripVertical className="size-4" />
                            </button>
                          ) : null}
                          {index + 1}
                        </span>
                      </td>
                      <td className="py-2 pr-2">{cantidadInput(row)}</td>
                      <td className="whitespace-nowrap py-2 pr-2 font-mono text-xs">
                        {row.clave}
                      </td>
                      {/* max-w-0 + w-full: the product cell takes the leftover width and truncates instead of pushing Importe out. */}
                      <td className="w-full min-w-[160px] max-w-0 py-2 pr-2">
                        {editable ? (
                          <div
                            className="flex min-w-0 cursor-not-allowed items-center justify-between gap-2 rounded-md border bg-muted/30 px-2 py-1 text-muted-foreground"
                            title={row.descripcion}
                            aria-disabled
                          >
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate">
                                {splitDescription(row.descripcion)[0]}
                              </span>
                              {splitDescription(row.descripcion)[1] ? (
                                <span className="truncate text-xs">
                                  {splitDescription(row.descripcion)[1]}
                                </span>
                              ) : null}
                            </span>
                            <LuChevronDown className="size-4 shrink-0" />
                          </div>
                        ) : (
                          <div
                            className="flex min-w-0 flex-col"
                            title={row.descripcion}
                          >
                            <span className="truncate">
                              {splitDescription(row.descripcion)[0]}
                            </span>
                            {splitDescription(row.descripcion)[1] ? (
                              <span className="truncate text-xs text-muted-foreground">
                                {splitDescription(row.descripcion)[1]}
                              </span>
                            ) : null}
                          </div>
                        )}
                        {editable ? null : (
                          <PartidaSecondLevel
                            quoteId={quoteId}
                            lineId={row.id}
                            fields={row.fields}
                            editable={false}
                            onStatus={setQuoteSaveStatus}
                          />
                        )}
                      </td>
                      <td className="py-2 pr-2">{row.fields.marca ?? "—"}</td>
                      <td className="py-2 pr-2">{row.fields.modelo ?? "—"}</td>
                      <td className="py-2 pr-2">
                        <span className="flex flex-col items-start gap-1">
                          {row.fields.opcional ? <OptionalChip /> : null}
                          {row.unidad === "m2" ? <MotorChip /> : null}
                        </span>
                      </td>
                      <td className="py-2 pr-2">
                        <ObservacionesCell
                          quoteId={quoteId}
                          lineId={row.id}
                          fields={row.fields}
                          editable={editable}
                          names={names}
                          onStatus={setQuoteSaveStatus}
                        />
                      </td>
                      <td className="py-2 pr-2 text-right">
                        {precioCell(row)}
                      </td>
                      <td className="py-2 pr-2">{descInput(row)}</td>
                      <td className="py-2 text-right font-bold">
                        {money(importeOf(index))}
                      </td>
                    </tr>
                    {editable ? (
                      <tr
                        className={cn(
                          "border-b last:border-0",
                          row.fields.opcional && "opacity-60",
                          dragging === row.id && "bg-muted"
                        )}
                      >
                        <td colSpan={11} className="pb-3 pl-8">
                          <div className="flex items-center gap-4">
                            <PartidaSecondLevel
                              quoteId={quoteId}
                              lineId={row.id}
                              fields={row.fields}
                              editable={editable}
                              onStatus={setQuoteSaveStatus}
                            />
                            <div className="flex justify-end gap-1">
                              <OptionalToggle
                                quoteId={quoteId}
                                lineId={row.id}
                                optional={row.fields.opcional === true}
                                onStatus={setQuoteSaveStatus}
                              />
                              <IconButton
                                aria-label={t({
                                  message: "Delete line item",
                                  context: "quote"
                                })}
                                variant="ghost"
                                icon={<LuTrash2 />}
                                isDisabled={
                                  !editable || deleteFetcher.state !== "idle"
                                }
                                onClick={() => removeRow(row)}
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <AddPartidaDialog
            quoteId={quoteId}
            editable={editable}
            tax={{
              taxPercent:
                quoteData.resolvedTax?.taxPercent ??
                (customer as { taxPercent?: number | null } | null)
                  ?.taxPercent ??
                0,
              taxCodeId: quoteData.resolvedTax?.taxCodeId ?? undefined
            }}
          />
        </CardContent>
      </Card>

      {/* Bitácora interna = Carbon's own quote notes editor (internal tab; the
          external tab is what the customer sees). Carbon saves it on change. */}
      {copiadaDe || copies.length > 0 ? (
        // COT-B16: the original and its copies point at each other.
        <Card>
          <CardContent className="flex flex-col gap-1 pt-4 text-sm">
            {copiadaDe ? (
              <p>
                {t({ message: "Copied from", context: "quote" })}{" "}
                <Link
                  className="underline underline-offset-4"
                  to={path.to.quoteDetails(copiadaDe.id)}
                >
                  {copiadaDe.folio}
                </Link>
              </p>
            ) : null}
            {copies.length > 0 ? (
              <p className="flex flex-wrap gap-x-2">
                {t({
                  message: "Copied for other customers:",
                  context: "quote"
                })}
                {copies.map((copy) => (
                  <Link
                    key={copy.id}
                    className="underline underline-offset-4"
                    to={path.to.quoteDetails(copy.id)}
                  >
                    {copy.quoteId}
                  </Link>
                ))}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <OpportunityNotes
        key={`notes-${quoteId}`}
        id={quoteId ?? null}
        table="quote"
        title={t({ message: "Internal log", context: "quote" })}
        internalDescription={t({ message: "Internal notes", context: "quote" })}
        internalNotes={internalNotes}
        externalNotes={externalNotes}
      />

      {historyDrawer}
      <QuoteFollowUp
        quoteId={quoteId}
        status={quote.status ?? ""}
        isCurrentRevision={isCurrentRevision(
          quote.revisionId ?? 0,
          quoteData.revisionIds ?? []
        )}
        entries={quoteData.followUps ?? []}
        names={names}
      />

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between border-b bg-transparent">
          <div className="flex min-w-0 flex-col gap-1">
            <CardTitle>
              {t({ message: "Quote log", context: "quote" })}
            </CardTitle>
            <CardDescription>
              {t({
                message: "Shipments, approval and auditable changes",
                context: "quote"
              })}
            </CardDescription>
          </div>
          {historyTrigger}
        </CardHeader>
      </Card>

      <div className="z-10 mt-auto flex flex-col gap-2 rounded-md border bg-card px-4 py-3 shadow-md md:sticky md:bottom-0 md:flex-row md:flex-wrap md:items-center md:justify-end md:gap-8">
        <div className="grid grid-cols-3 gap-x-3 gap-y-2 text-xs md:contents md:text-sm">
          <div>
            <div className="text-muted-foreground">
              {t({ message: "List price", context: "quote" })}
            </div>
            <div className="font-medium">{usd(totals.lista)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "Line discounts", context: "quote" })}
            </div>
            <div className="font-medium">{usd(totals.descPartidas)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "Global discount", context: "quote" })}
            </div>
            <div className="flex items-center gap-2 font-medium">
              <GlobalDiscountField
                quoteId={quoteId}
                value={globalPct}
                editable={editable}
                onStatus={setQuoteSaveStatus}
              />
              {usd(totals.descGlobal)}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "Subtotal", context: "quote" })}
            </div>
            <div className="font-medium">{usd(totals.subtotal)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "VAT 16%", context: "quote" })}
            </div>
            <div className="font-medium">{usd(totals.iva)}</div>
          </div>
          {totals.opcionales > 0 ? (
            <div>
              <div className="text-muted-foreground">
                {t({ message: "Optionals would add", context: "quote" })}
              </div>
              <div className="font-medium">{usd(totals.opcionales)}</div>
            </div>
          ) : null}
        </div>
        <div className="flex items-baseline justify-between whitespace-nowrap md:block">
          <span className="text-sm text-muted-foreground">
            {t({ message: "Total USD", context: "quote" })}{" "}
          </span>
          <span className="text-2xl font-bold">{usd(totals.total)}</span>
          {totals.incompleto ? (
            <span
              role="status"
              className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"
            >
              {t({ message: "Incomplete", context: "quote" })}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
