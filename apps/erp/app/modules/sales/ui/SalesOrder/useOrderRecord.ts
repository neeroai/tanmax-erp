// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useMemo } from "react";
import { useParams } from "react-router";
import { useRouteData } from "~/hooks";
import { usePeople } from "~/stores";
import { path } from "~/utils/path";
import { orderEditBlock, stepBlock } from "../../orders.tanmax.historial";
import {
  ORDER_APPROVALS,
  type OrderApproval,
  orderApprovalDocument,
  orderSteps,
  takesDownPayment
} from "../../orders.tanmax.reglas";

import {
  type RequirementMark,
  takesRequirements
} from "../../orders.tanmax.requisitos";

export type DownPaymentRow = {
  id: string;
  amount: number;
  paymentDate: string;
  status: string;
  decisionBy: string | null;
  decisionAt: string | null;
  decisionNotes: string | null;
  createdBy: string | null;
  createdAt: string;
};

export type ApprovalRow = {
  id: string;
  documentType: string;
  status: string;
  requestedBy: string | null;
  requestedAt: string;
  requestNotes: string | null;
  decisionBy: string | null;
  decisionAt: string | null;
  decisionNotes: string | null;
};

export type TransitionRow = {
  id: string;
  fromStatus: string | null;
  status: string;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
};

export type VersionRow = {
  id: string;
  version: number;
  operation: string;
  before: unknown;
  after: unknown;
  createdBy: string | null;
  createdAt: string;
};

type OrderRecordData = {
  salesOrder: {
    id: string | null;
    status: string | null;
    customFields: unknown;
    receiptPromisedDate?: string | null;
  };
  downPayments: DownPaymentRow[];
  requirements: RequirementMark[];
  approvals: ApprovalRow[];
  transitions: TransitionRow[];
  versions: VersionRow[];
  version: number;
  /** An approval rule covers production in this company. */
  productionNeedsApproval: boolean;
  approver: Record<OrderApproval, boolean>;
};

const approvalOfDocument = Object.fromEntries(
  ORDER_APPROVALS.map((approval) => [orderApprovalDocument[approval], approval])
) as Record<string, OrderApproval>;

/**
 * What the order record's cards share: the rows the loader read, the order's
 * three steps, whether it takes a down payment and whether its lines can change.
 */
export function useOrderRecord() {
  const { orderId } = useParams();
  if (!orderId) throw new Error("Could not find orderId");
  const data = useRouteData<OrderRecordData>(path.to.salesOrder(orderId));
  if (!data) throw new Error("Could not find order data");

  return useMemo(() => {
    const status = data.salesOrder.status ?? "";
    const tipo =
      (data.salesOrder.customFields as { tipo?: string } | null)?.tipo ?? null;
    const taxesDownPayment = takesDownPayment({ status, tipo });
    const having = (state: "Approved" | "Pending") =>
      ORDER_APPROVALS.filter((approval) =>
        data.approvals.some(
          (row) =>
            row.status === state &&
            approvalOfDocument[row.documentType] === approval
        )
      );
    const approved = having("Approved");
    const pending = having("Pending");
    const validated = data.downPayments.filter(
      (payment) => payment.status === "Validated"
    );
    const hasDownPayment = validated.length > 0;
    const steps = orderSteps({ status, hasDownPayment, approved, pending }).map(
      (step) => ({
        ...step,
        // The latest request of the step, to show who decided and when.
        request:
          data.approvals.find(
            (row) => approvalOfDocument[row.documentType] === step.step
          ) ?? null,
        block:
          step.state === "waiting"
            ? stepBlock(step.step, { status, hasDownPayment, approved })
            : null
      })
    );
    const cancellation =
      data.approvals.find(
        (row) =>
          row.status === "Pending" &&
          approvalOfDocument[row.documentType] === "Cancellation"
      ) ?? null;
    const editBlock = orderEditBlock({
      status,
      productionApproved: approved.includes("Production")
    });
    return {
      orderId,
      status,
      taxesDownPayment,
      takesRequirements: takesRequirements(tipo),
      hasDownPayment,
      // Null, never 0: no validated down payment is not a down payment of 0.
      validatedDownPayment: hasDownPayment
        ? validated.reduce((sum, row) => sum + Number(row.amount), 0)
        : null,
      // The first thing an order waits for, while nobody registered it.
      needsDownPayment:
        taxesDownPayment &&
        data.productionNeedsApproval &&
        ["Confirmed", "Measuring", "Measured"].includes(status) &&
        !data.downPayments.some((payment) => payment.status !== "Rejected"),
      // Without its authorization the database refuses production.
      productionOpen:
        !taxesDownPayment ||
        !data.productionNeedsApproval ||
        (hasDownPayment && approved.includes("Production")),
      steps,
      cancellation,
      pendingDownPayments: data.downPayments.filter(
        (payment) => payment.status === "Pending"
      ),
      editBlock,
      editable: editBlock === null,
      ...data
    };
  }, [data, orderId]);
}

/** A person's name from the company's people list, «—» when unknown. */
export function usePersonName() {
  const [people] = usePeople();
  const names = useMemo(
    () => new Map(people.map((person) => [person.id, person.name])),
    [people]
  );
  return (id: string | null | undefined) => (id ? (names.get(id) ?? "—") : "—");
}
