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
  Input,
  Label,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  useViewport
} from "@carbon/react";
import { formatDateTime } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { LuPlus } from "react-icons/lu";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { RECEIPT_MIME_TYPES, receiptRefusal } from "../../orders.tanmax.reglas";
import {
  missingRequirements,
  REQUIREMENT_NOTE_MAX,
  REQUIREMENTS,
  type RequirementCode,
  requirementRefusal,
  requirementStates
} from "../../orders.tanmax.requisitos";
import { useOrderAction } from "./useOrderAction";
import { useOrderRecord, usePersonName } from "./useOrderRecord";
import { useRequirementLabel } from "./useRequirementLabel";

const field =
  "min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2";

// Mounted only while the dialog is open, so each opening starts clean.
function RequirementForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const { orderId } = useOrderRecord();
  const label = useRequirementLabel();
  const [clientRefusal, setClientRefusal] = useState<string | null>(null);
  const { fetcher, refusal } = useOrderAction(onClose);

  const check = (form: HTMLFormElement): string | null => {
    const data = new FormData(form);
    const file = data.get("file");
    const hasFile = file instanceof File && file.size > 0;
    if (hasFile && receiptRefusal(file)) {
      return t({
        message: "The file must be a PDF or an image up to 4 MB",
        context: "order"
      });
    }
    const missing = requirementRefusal({
      requirement: data.get("requirement") as RequirementCode,
      met: data.get("met") === "yes",
      note: String(data.get("note") ?? "").trim() || null,
      hasFile
    });
    if (missing === "file") {
      return t({
        message: "Attach the file that backs the requirement",
        context: "order"
      });
    }
    return missing === "note"
      ? t({
          message: "Write which customer data is missing",
          context: "order"
        })
      : null;
  };

  return (
    <fetcher.Form
      method="post"
      encType="multipart/form-data"
      action={path.to.salesOrderRequirement(orderId)}
      onSubmit={(event) => {
        const problem = check(event.currentTarget);
        setClientRefusal(problem);
        if (problem) event.preventDefault();
      }}
    >
      <ModalHeader>
        <ModalTitle>
          {t({ message: "Mark requirement", context: "order" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="requirement-code">
              {t({ message: "Requirement", context: "order" })}
            </Label>
            <select id="requirement-code" name="requirement" className={field}>
              {REQUIREMENTS.map(({ code }) => (
                <option key={code} value={code}>
                  {label(code)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="requirement-met">
              {t({ message: "State", context: "order" })}
            </Label>
            <select id="requirement-met" name="met" className={field}>
              <option value="yes">
                {t({ message: "Met", context: "order" })}
              </option>
              <option value="no">
                {t({ message: "Pending", context: "order" })}
              </option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="requirement-note">
              {t({ message: "Note", context: "order" })}
            </Label>
            <Input
              id="requirement-note"
              name="note"
              maxLength={REQUIREMENT_NOTE_MAX}
              autoComplete="off"
              className="min-h-11"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="requirement-file">
              {t({ message: "File", context: "order" })}
            </Label>
            <Input
              id="requirement-file"
              name="file"
              type="file"
              accept={RECEIPT_MIME_TYPES.join(",")}
              className="min-h-11"
            />
            <span className="text-xs text-muted-foreground">
              {t({
                message: "PDF, JPEG, PNG or WebP, up to 4 MB",
                context: "order"
              })}
            </span>
          </div>
          {clientRefusal || refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {clientRefusal ?? refusal}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" size="lg" onClick={onClose}>
          {t({ message: "Cancel", context: "order" })}
        </Button>
        <Button
          type="submit"
          size="lg"
          isLoading={fetcher.state !== "idle"}
          isDisabled={fetcher.state !== "idle"}
        >
          {t({ message: "Mark requirement", context: "order" })}
        </Button>
      </ModalFooter>
    </fetcher.Form>
  );
}

/** «Requisitos y evidencias»: the order's four papers (PED-G4). They block nothing. */
export function OrderRequirements() {
  const { t, i18n } = useLingui();
  const { requirements, takesRequirements, orderId, status } = useOrderRecord();
  const cancelled = status === "Cancelled";
  const { isPhone } = useViewport();
  const permissions = usePermissions();
  const personName = usePersonName();
  const label = useRequirementLabel();
  const [marking, setMarking] = useState(false);

  // A cancelled order chases no papers; what was uploaded stays readable.
  if (!takesRequirements || (cancelled && requirements.length === 0)) {
    return null;
  }
  const states = requirementStates(requirements);
  const missing = missingRequirements(states).length;

  const stateLabel = {
    met: t({ message: "Met", context: "order" }),
    pending: t({ message: "Pending", context: "order" }),
    missing: t({ message: "Not uploaded", context: "order" })
  };
  const stateClass = {
    met: "bg-emerald-100 text-emerald-800",
    pending: "bg-amber-100 text-amber-800",
    missing: "bg-muted text-muted-foreground"
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between border-b bg-transparent">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle>
            {t({ message: "Requirements and evidence", context: "order" })}
          </CardTitle>
          <CardDescription>
            {missing === 0
              ? t({ message: "Complete", context: "order" })
              : t({ message: `${missing} of 4 missing`, context: "order" })}
          </CardDescription>
        </div>
        {isPhone ||
        cancelled ||
        !permissions.has({ "sales.salesOrders": "Edit" }) ? null : (
          <CardAction className="p-0 pr-0">
            <Button
              variant="secondary"
              leftIcon={<LuPlus />}
              onClick={() => setMarking(true)}
            >
              {t({ message: "Mark requirement", context: "order" })}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y pt-2">
          {states.map(({ code, state, mark }) => (
            <li key={code} className="flex min-w-0 flex-col gap-1 py-3 text-sm">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{label(code)}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${stateClass[state]}`}
                >
                  {stateLabel[state]}
                </span>
              </div>
              {mark?.note ? (
                <p className="min-w-0 break-words">{mark.note}</p>
              ) : null}
              {mark ? (
                <div className="min-w-0 break-words text-muted-foreground">
                  {personName(mark.createdBy)}
                  {" · "}
                  {formatDateTime(mark.createdAt, i18n.locale)}
                </div>
              ) : null}
              {mark?.hasFile ? (
                <a
                  href={path.to.file.salesOrderRequirement(orderId, mark.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 w-fit items-center text-sm text-primary underline-offset-4 hover:underline"
                >
                  {t({ message: "Open file", context: "order" })}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
      <Modal open={marking} onOpenChange={(next) => !next && setMarking(false)}>
        <ModalContent>
          <RequirementForm onClose={() => setMarking(false)} />
        </ModalContent>
      </Modal>
    </Card>
  );
}
