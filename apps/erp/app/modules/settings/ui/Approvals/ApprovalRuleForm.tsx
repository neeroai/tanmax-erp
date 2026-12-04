// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { Boolean, MultiSelect, Number, ValidatedForm } from "@carbon/form";
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  HStack,
  useRouteData,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  approvalRuleDocumentTypes,
  approvalRuleValidator,
  type ApprovalDocumentType
} from "@tanmax/plataforma/approvals";
import { Employee, Hidden, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";

type Rule = Database["public"]["Tables"]["approvalRule"]["Row"];
type Props = {
  rule: Rule | null;
  documentType: ApprovalDocumentType | null;
  open: boolean;
  onClose: () => void;
};

export default function ApprovalRuleForm({
  rule,
  documentType,
  open,
  onClose
}: Props) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const data = useRouteData<{ approvalGroups: { id: string; name: string }[] }>(
    path.to.approvalRules
  );
  const isEditing = !!rule;
  // Both the new and the edit action gate on Edit.
  const isDisabled = !permissions.has({ "settings.approvalRules": "Edit" });
  const ruleDocumentType = approvalRuleDocumentTypes.find(
    (type) => type === documentType
  );
  if (!ruleDocumentType) return null;
  return (
    <Drawer
      open={open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerContent size="sm">
        <ValidatedForm
          validator={approvalRuleValidator}
          method="post"
          action={
            rule
              ? path.to.approvalRule(rule.id)
              : path.to.newApprovalRule(ruleDocumentType)
          }
          defaultValues={{
            id: rule?.id,
            documentType: ruleDocumentType,
            enabled: rule?.enabled ?? true,
            lowerBoundAmount: rule?.lowerBoundAmount ?? 0,
            approverGroupIds: rule?.approverGroupIds ?? [],
            defaultApproverId: rule?.defaultApproverId ?? undefined
          }}
          className="flex flex-col h-full"
        >
          <DrawerHeader>
            <DrawerTitle>
              {isEditing ? (
                <Trans>Edit approval rule</Trans>
              ) : (
                <Trans>New approval rule</Trans>
              )}
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <Hidden name="id" />
            <Hidden name="documentType" />
            <VStack spacing={4}>
              <Boolean name="enabled" label={t`Enabled`} bordered />
              {documentType === "purchaseOrder" && (
                <Number
                  name="lowerBoundAmount"
                  label={t`Amount from which this tier applies`}
                  helperText={t`In the company currency`}
                  minValue={0}
                />
              )}
              <MultiSelect
                name="approverGroupIds"
                label={t`Approver groups`}
                options={(data?.approvalGroups ?? []).map((group) => ({
                  value: group.id,
                  label: group.name
                }))}
              />
              <Employee name="defaultApproverId" label={t`Default approver`} />
            </VStack>
          </DrawerBody>
          <DrawerFooter>
            <HStack>
              <Submit isDisabled={isDisabled}>
                <Trans>Save</Trans>
              </Submit>
              <Button size="md" variant="solid" onClick={onClose}>
                <Trans>Cancel</Trans>
              </Button>
            </HStack>
          </DrawerFooter>
        </ValidatedForm>
      </DrawerContent>
    </Drawer>
  );
}
