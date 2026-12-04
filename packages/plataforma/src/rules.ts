// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: the sales line forms and document modals (QuoteFinalizeModal, QuoteLineForm,
// SalesOrder*, SalesInvoice*, SalesRFQHeader), the inventory post modals (Receipt*,
// Shipment*, StockTransfers/*, WarehouseTransfers, UnscrapModal, InventoryStorageUnits),
// and the {part,material,tool,consumable}+/$itemId.sales loaders. An enforcement action
// answers `{ violations, ruleNames }` when a rule blocks; the form resubmits with
// `acknowledged=true` once the person accepts the warnings (route actions read it).

import type { Database } from "@carbon/database";
import { useAction } from "@carbon/query";
import {
  Badge,
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { ruleAppliesToItem, toItemFilter } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, useCallback, useRef, useState } from "react";

type Client = SupabaseClient<Database>;
type RuleViolation = {
  ruleId: string;
  severity: "error" | "warn";
  message: string;
  lineId?: string;
};
type Blocked = {
  violations: RuleViolation[];
  ruleNames: Record<string, string>;
};

function blockedOf(data: unknown): Blocked | null {
  if (!data || typeof data !== "object") return null;
  const violations = (data as { violations?: unknown }).violations;
  if (!Array.isArray(violations) || violations.length === 0) return null;
  return {
    violations: violations as RuleViolation[],
    ruleNames: ((data as { ruleNames?: Record<string, string> }).ruleNames ??
      {}) as Record<string, string>
  };
}

/**
 * Submit an enforcement action and show what its rules refused. An error rule
 * can only be read; warnings can be accepted, which resubmits the same values
 * with `acknowledged=true`. `onSuccess` runs once the action answers without
 * violations; `onError` when it refuses for another reason.
 */
export function useRuleViolations<T = any>(options: {
  action: string;
  onSuccess?: (data: any) => void;
  /** A refusal that is not a rule violation (the action's own error). */
  onError?: (data: any) => void;
}) {
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const lastSubmitted = useRef<FormData | null>(null);
  const callbacks = useRef(options);
  callbacks.current = options;

  const fetcher = useAction<T>({
    onSettled: (data) => {
      const found = blockedOf(data);
      setBlocked(found);
    },
    onSuccess: (data) => {
      if (blockedOf(data)) return;
      callbacks.current.onSuccess?.(data);
    },
    // A violation answer is shown in the modal, never handed to onError.
    ...(options.onError
      ? {
          onError: (data: any) => {
            if (blockedOf(data)) return;
            callbacks.current.onError?.(data);
          }
        }
      : {})
  });
  // A ValidatedForm posts through the fetcher itself: keep what it sent, so an
  // acknowledgement resubmits the same values.
  if (fetcher.formData) lastSubmitted.current = fetcher.formData;

  const submit = useCallback(
    (formData: FormData) => {
      lastSubmitted.current = formData;
      fetcher.submit(formData, {
        method: "post",
        action: callbacks.current.action
      });
    },
    [fetcher]
  );

  const acknowledge = useCallback(() => {
    const sent = lastSubmitted.current;
    const formData = new FormData();
    if (sent)
      for (const [key, value] of sent.entries())
        if (key !== "acknowledged") formData.append(key, value);
    formData.set("acknowledged", "true");
    setBlocked(null);
    fetcher.submit(formData, {
      method: "post",
      action: callbacks.current.action
    });
  }, [fetcher]);

  const close = useCallback(() => setBlocked(null), []);

  const ViolationModal = useCallback(
    () =>
      blocked
        ? createElement(RuleViolationModal, {
            blocked,
            isSubmitting: fetcher.state !== "idle",
            onAcknowledge: acknowledge,
            onClose: close
          })
        : null,
    [blocked, fetcher.state, acknowledge, close]
  );

  return {
    fetcher,
    submit,
    acknowledge,
    violations: blocked?.violations ?? [],
    ruleNames: blocked?.ruleNames ?? {},
    isBlocked: blocked !== null,
    ViolationModal
  };
}

/** The violations of one blocked attempt, grouped by rule. */
export function RuleViolationModal({
  blocked,
  isSubmitting,
  onAcknowledge,
  onClose
}: {
  blocked: Blocked;
  isSubmitting: boolean;
  onAcknowledge: () => void;
  onClose: () => void;
}) {
  const hasError = blocked.violations.some(
    (violation) => violation.severity === "error"
  );
  const rows = blocked.violations.map((violation, index) =>
    createElement(
      "li",
      {
        key: `${violation.ruleId}-${violation.lineId ?? ""}-${index}`,
        className: "flex flex-col gap-1 border-b py-2"
      },
      createElement(
        "div",
        { className: "flex items-center gap-2" },
        createElement(
          Badge,
          { variant: violation.severity === "error" ? "red" : "yellow" },
          violation.severity === "error" ? "Bloquea" : "Advertencia"
        ),
        createElement(
          "span",
          { className: "font-medium" },
          blocked.ruleNames[violation.ruleId] ?? "Regla"
        )
      ),
      createElement(
        "span",
        { className: "text-sm text-muted-foreground" },
        violation.message
      )
    )
  );
  return createElement(
    Modal,
    {
      open: true,
      onOpenChange: (open: boolean) => (!open ? onClose() : undefined)
    },
    createElement(
      ModalContent,
      null,
      createElement(
        ModalHeader,
        null,
        createElement(
          ModalTitle,
          null,
          hasError
            ? "Una regla bloquea esta operación"
            : "Revisa estas advertencias"
        ),
        createElement(
          ModalDescription,
          null,
          hasError
            ? "Corrige lo que señalan las reglas para continuar."
            : "Puedes continuar si las aceptas; quedará registrado."
        )
      ),
      createElement(
        ModalBody,
        null,
        createElement("ul", { className: "flex flex-col" }, ...rows)
      ),
      createElement(
        ModalFooter,
        null,
        createElement(
          Button,
          { variant: "secondary", onClick: onClose },
          "Cerrar"
        ),
        hasError
          ? null
          : createElement(
              Button,
              {
                onClick: onAcknowledge,
                isLoading: isSubmitting,
                isDisabled: isSubmitting
              },
              "Aceptar y continuar"
            )
      )
    )
  );
}

type SalesRuleRow = Pick<
  Database["public"]["Tables"]["enforcementRule"]["Row"],
  | "id"
  | "name"
  | "severity"
  | "message"
  | "active"
  | "surfaces"
  | "filteredItemTypes"
  | "filteredItemGroupIds"
  | "filteredItemMatchAll"
>;

/**
 * The sales rules that cover an item: its pins, then every rule whose item
 * filters reach it (marked `__all__`, removed by editing the rule's filters).
 */
export async function getSalesRuleAssignmentsForItem(
  client: Client,
  args: { itemId: string; companyId: string }
) {
  const { itemId, companyId } = args;
  const [rules, item, cost] = await Promise.all([
    client
      .from("enforcementRule")
      .select(
        "id, name, severity, message, active, surfaces, filteredItemTypes, filteredItemGroupIds, filteredItemMatchAll"
      )
      .eq("companyId", companyId)
      .eq("family", "sales")
      .order("name"),
    client
      .from("item")
      .select("id, type")
      .eq("companyId", companyId)
      .eq("id", itemId)
      .maybeSingle(),
    client
      .from("itemCost")
      .select("itemPostingGroupId")
      .eq("companyId", companyId)
      .eq("itemId", itemId)
      .maybeSingle()
  ]);
  const failed = rules.error ?? item.error ?? cost.error;
  if (failed) return { data: null, error: failed };
  const salesRules = (rules.data ?? []) as SalesRuleRow[];
  const pins =
    salesRules.length === 0
      ? { data: [] as { ruleId: string }[], error: null }
      : await client
          .from("enforcementRuleItemAssignment")
          .select("ruleId")
          .eq("companyId", companyId)
          .eq("itemId", itemId)
          .in(
            "ruleId",
            salesRules.map((rule) => rule.id)
          );
  if (pins.error) return { data: null, error: pins.error };
  const pinned = new Set((pins.data ?? []).map((row) => row.ruleId));
  const itemContext = {
    type: item.data?.type,
    itemPostingGroupId: cost.data?.itemPostingGroupId ?? null
  };
  type Assigned = {
    ruleId: string;
    salesRule: {
      id: string;
      name: string;
      severity: "error" | "warn";
      message: string;
      active: boolean;
      surfaces: any;
    };
    inheritedFromId: string | null;
    inheritedFromName: string | null;
  };
  const rows = salesRules.flatMap((rule): Assigned[] => {
    const salesRule = {
      id: rule.id,
      name: rule.name,
      severity: rule.severity as "error" | "warn",
      message: rule.message,
      active: rule.active,
      surfaces: rule.surfaces as any
    };
    if (pinned.has(rule.id))
      return [
        {
          ruleId: rule.id,
          salesRule,
          inheritedFromId: null,
          inheritedFromName: null
        }
      ];
    if (item.data && ruleAppliesToItem(itemContext, toItemFilter(rule))) {
      return [
        {
          ruleId: rule.id,
          salesRule,
          inheritedFromId: "__all__",
          inheritedFromName: null
        }
      ];
    }
    return [];
  });
  return { data: rows, error: null };
}

/** Every sales rule of the company, to pin from. */
export async function getSalesRulesList(client: Client, companyId: string) {
  const rules = await client
    .from("enforcementRule")
    .select("id, name, severity, active")
    .eq("companyId", companyId)
    .eq("family", "sales")
    .order("name");
  if (rules.error) return { data: null, error: rules.error };
  return {
    data: (rules.data ?? []).map((rule) => ({
      ...rule,
      severity: rule.severity as "error" | "warn"
    })),
    error: null
  };
}
