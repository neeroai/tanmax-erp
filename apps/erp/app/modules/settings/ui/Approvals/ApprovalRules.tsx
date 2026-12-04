// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HStack,
  ScrollArea,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ApprovalDocumentType } from "@tanmax/plataforma/approvals";
import type { ApprovalRuleRow } from "@tanmax/plataforma/approvals.server";
import { useState } from "react";
import { Link } from "react-router";
import { EmployeeAvatar } from "~/components";
import { ConfirmDelete } from "~/components/Modals";
import { SettingsPage, SettingsPageHeading } from "~/components/SettingsPage";
import { useCurrencyFormatter, usePermissions } from "~/hooks";
import { path } from "~/utils/path";

type Rule = ApprovalRuleRow & {
  approverGroupNames: string[];
};
type Props = {
  poRules: Rule[];
  qdRules: Rule[];
  supplierRules: Rule[];
  changeOrderRules: Rule[];
  changeRequestRules: Rule[];
  /** The four approvals of a sales order, one rule each. */
  salesOrderRules: Rule[];
};

export default function ApprovalRules({
  poRules,
  qdRules,
  supplierRules,
  changeOrderRules,
  changeRequestRules,
  salesOrderRules
}: Props) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const currency = useCurrencyFormatter();
  const [deleting, setDeleting] = useState<string | null>(null);
  const rulesOf = (type: ApprovalDocumentType) =>
    salesOrderRules.filter((rule) => rule.documentType === type);
  const sections: {
    type: ApprovalDocumentType;
    title: string;
    rules: Rule[];
  }[] = [
    {
      type: "purchaseOrder",
      title: t`Purchase Orders`,
      rules: [...poRules].sort(
        (a, b) => (a.lowerBoundAmount ?? 0) - (b.lowerBoundAmount ?? 0)
      )
    },
    { type: "qualityDocument", title: t`Quality Documents`, rules: qdRules },
    { type: "supplier", title: t`Suppliers`, rules: supplierRules },
    { type: "changeOrder", title: t`Change Notices`, rules: changeOrderRules },
    {
      type: "projectChangeRequest",
      title: t`Project Change Requests`,
      rules: changeRequestRules
    },
    {
      type: "salesOrderSupply",
      title: t({ message: "Orders: supply", context: "order" }),
      rules: rulesOf("salesOrderSupply")
    },
    {
      type: "salesOrderProduction",
      title: t({ message: "Orders: production", context: "order" }),
      rules: rulesOf("salesOrderProduction")
    },
    {
      type: "salesOrderDelivery",
      title: t({ message: "Orders: delivery", context: "order" }),
      rules: rulesOf("salesOrderDelivery")
    },
    {
      type: "salesOrderCancellation",
      title: t({ message: "Orders: cancellation", context: "order" }),
      rules: rulesOf("salesOrderCancellation")
    },
    {
      type: "quoteDiscard",
      title: t({ message: "Quotes: discard", context: "quote" }),
      rules: rulesOf("quoteDiscard")
    },
    {
      type: "serviceVisit",
      title: t({ message: "Visits: authorization", context: "visit" }),
      rules: rulesOf("serviceVisit")
    }
  ];
  return (
    <ScrollArea className="w-full h-[calc(100dvh-var(--topbar-height)-var(--content-inset))]">
      <SettingsPage>
        <SettingsPageHeading>
          <Trans>Approval Rules</Trans>
        </SettingsPageHeading>
        {sections.map(({ type, title, rules }) => (
          <Card key={type} className="w-full">
            <CardHeader>
              <HStack className="justify-between w-full">
                <CardTitle>{title}</CardTitle>
                {permissions.has({ "settings.approvalRules": "Edit" }) &&
                  // Only purchase orders take amount tiers; every other type has one rule.
                  (type === "purchaseOrder" || rules.length === 0) && (
                    <Button asChild variant="secondary">
                      <Link to={path.to.newApprovalRule(type)}>
                        <Trans>New rule</Trans>
                      </Link>
                    </Button>
                  )}
              </HStack>
            </CardHeader>
            <CardContent>
              <VStack spacing={4} className="items-stretch">
                {rules.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    <Trans>No approval rules</Trans>
                  </p>
                )}
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-t py-3"
                  >
                    <div className="flex flex-col gap-2">
                      {type === "purchaseOrder" && (
                        <span className="font-medium">
                          <Trans>
                            From {currency.format(rule.lowerBoundAmount ?? 0)}
                          </Trans>
                        </span>
                      )}
                      <div>
                        <Trans>Approver groups</Trans>:{" "}
                        {rule.approverGroupNames.join(", ") || "—"}
                      </div>
                      <div className="flex items-center gap-2">
                        <Trans>Default approver</Trans>:{" "}
                        {rule.defaultApproverId ? (
                          <EmployeeAvatar employeeId={rule.defaultApproverId} />
                        ) : (
                          "—"
                        )}
                      </div>
                      <div>
                        {rule.enabled ? (
                          <Badge variant="green">
                            <Trans>Enabled</Trans>
                          </Badge>
                        ) : (
                          <Badge variant="red">
                            <Trans>Disabled</Trans>
                          </Badge>
                        )}
                      </div>
                    </div>
                    <HStack>
                      {permissions.has({
                        "settings.approvalRules": "Edit"
                      }) && (
                        <Button asChild variant="secondary">
                          <Link to={path.to.approvalRule(rule.id)}>
                            <Trans>Edit</Trans>
                          </Link>
                        </Button>
                      )}
                      {permissions.has({
                        "settings.approvalRules": "Full"
                      }) && (
                        <Button
                          variant="secondary"
                          onClick={() => setDeleting(rule.id)}
                        >
                          <Trans>Delete</Trans>
                        </Button>
                      )}
                    </HStack>
                  </div>
                ))}
              </VStack>
            </CardContent>
          </Card>
        ))}
      </SettingsPage>
      <ConfirmDelete
        isOpen={deleting !== null}
        action={deleting ? path.to.deleteApprovalRule(deleting) : ""}
        name={t`approval rule`}
        text={t`Are you sure you want to delete this approval rule?`}
        onCancel={() => setDeleting(null)}
        onSubmit={() => setDeleting(null)}
      />
    </ScrollArea>
  );
}
