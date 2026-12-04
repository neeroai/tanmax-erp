// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useIsSubmitting, ValidatedForm } from "@carbon/form";
import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconButton,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  VStack
} from "@carbon/react";
import { formatQuantity } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useId, useRef, useState } from "react";
import { LuPencil, LuTrash } from "react-icons/lu";
import {
  Combobox,
  Hidden,
  Input,
  Number as NumberField,
  Submit
} from "~/components/Form";
import { path } from "~/utils/path";
import { visitPieceValidator } from "../../service.visits";
import type { ServiceVisitPiece, VisitOrderLine } from "../../types";
import { useSubmissionGuard } from "./useSubmissionGuard";
import { useVisitAction } from "./useVisitAction";

const meters = (value: number) => formatQuantity(Number(value), "en-US");

/** The pieces measured or installed in this visit: width by height, in meters. */
export function VisitPieces({
  visitId,
  pieces,
  lines,
  canEdit
}: {
  visitId: string;
  pieces: ServiceVisitPiece[];
  lines: VisitOrderLine[];
  canEdit: boolean;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<ServiceVisitPiece | "new" | null>(
    null
  );
  const formId = useId();
  const pieceAction = useVisitAction(() => setEditing(null));
  const previousPieceResponse = useRef<unknown>(null);
  const validating = useIsSubmitting(formId);
  const submitting = pieceAction.isSubmitting;
  const guard = useSubmissionGuard(validating, submitting);
  const busy = validating || submitting || guard.guarded;
  const close = () => {
    if (!guard.pendingRef.current && !validating && !submitting)
      setEditing(null);
  };
  const editPiece = (piece: ServiceVisitPiece | "new") => {
    previousPieceResponse.current = pieceAction.fetcher.data;
    setEditing(piece);
  };
  const { fetcher, isSubmitting, refusal } = useVisitAction();
  const lineName = (id: string | null) =>
    lines.find((line) => line.id === id)?.description ?? null;
  const total = pieces.reduce(
    (sum, piece) => sum + Number(piece.width) * Number(piece.height),
    0
  );

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>{t({ message: "Pieces", context: "visit" })}</CardTitle>
        <CardDescription>
          {pieces.length === 0
            ? t({ message: "No pieces yet", context: "visit" })
            : pieces.length === 1
              ? t({
                  message: `1 piece · ${meters(total)} m²`,
                  context: "visit"
                })
              : t({
                  message: `${pieces.length} pieces · ${meters(total)} m²`,
                  context: "visit"
                })}
        </CardDescription>
        {canEdit ? (
          <CardAction>
            <Button variant="secondary" onClick={() => editPiece("new")}>
              {t({ message: "Add piece", context: "visit" })}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      {pieces.length > 0 ? (
        <CardContent>
          <ul className="flex flex-col divide-y">
            {pieces.map((piece) => (
              <li
                key={piece.id}
                className="flex min-w-0 items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0">
                  <div className="break-words font-medium">{piece.label}</div>
                  <div className="break-words text-muted-foreground">
                    {[piece.area, lineName(piece.salesOrderLineId)]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="tabular-nums">
                    {`${meters(piece.width)} × ${meters(piece.height)} m`}
                  </span>
                  {canEdit ? (
                    <>
                      <IconButton
                        variant="ghost"
                        icon={<LuPencil />}
                        aria-label={t({
                          message: "Edit piece",
                          context: "visit"
                        })}
                        onClick={() => editPiece(piece)}
                      />
                      <IconButton
                        variant="ghost"
                        icon={<LuTrash />}
                        isDisabled={isSubmitting}
                        aria-label={t({
                          message: "Delete piece",
                          context: "visit"
                        })}
                        onClick={() =>
                          fetcher.submit(
                            {
                              intent: "deletePiece",
                              id: piece.id,
                              expectedVersion: String(piece.version)
                            },
                            {
                              method: "post",
                              action: path.to.serviceVisitAction(visitId)
                            }
                          )
                        }
                      />
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </CardContent>
      ) : null}
      <Modal
        open={editing !== null}
        onOpenChange={busy ? undefined : (open) => !open && close()}
      >
        <ModalContent>
          {editing ? (
            <PieceForm
              formId={formId}
              busy={busy}
              onSubmitCapture={guard.begin}
              visitId={visitId}
              piece={editing === "new" ? null : editing}
              lines={lines}
              onClose={close}
              fetcher={
                pieceAction.fetcher.data === previousPieceResponse.current
                  ? { ...pieceAction.fetcher, data: undefined }
                  : pieceAction.fetcher
              }
              refusal={
                pieceAction.fetcher.data === previousPieceResponse.current
                  ? null
                  : pieceAction.refusal
              }
            />
          ) : null}
        </ModalContent>
      </Modal>
    </Card>
  );
}

function PieceForm({
  formId,
  busy,
  onSubmitCapture,
  fetcher,
  refusal,
  visitId,
  piece,
  lines,
  onClose
}: {
  formId: string;
  busy: boolean;
  onSubmitCapture: () => void;
  fetcher: ReturnType<typeof useVisitAction>["fetcher"];
  refusal: string | null;
  visitId: string;
  piece: ServiceVisitPiece | null;
  lines: VisitOrderLine[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  return (
    <ValidatedForm
      id={formId}
      onSubmitCapture={onSubmitCapture}
      isReadOnly={busy}
      method="post"
      action={path.to.serviceVisitAction(visitId)}
      validator={visitPieceValidator}
      defaultValues={{
        id: piece?.id,
        expectedVersion: piece?.version,
        label: piece?.label ?? "",
        area: piece?.area ?? undefined,
        width: piece ? Number(piece.width) : undefined,
        height: piece ? Number(piece.height) : undefined,
        salesOrderLineId: piece?.salesOrderLineId ?? undefined
      }}
      fetcher={fetcher}
    >
      <ModalHeader>
        <ModalTitle>
          {piece
            ? t({ message: "Edit piece", context: "visit" })
            : t({ message: "Add piece", context: "visit" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <VStack spacing={4}>
          <Hidden name="intent" value="piece" />
          <Hidden name="id" />
          <Hidden name="expectedVersion" />
          <Input
            name="label"
            label={t({ message: "Piece name", context: "visit" })}
          />
          <Input
            name="area"
            label={t({ message: "Area", context: "visit" })}
            isOptional
          />
          <div className="grid w-full grid-cols-2 gap-4">
            <NumberField
              name="width"
              label={t({ message: "Width (m)", context: "visit" })}
              minValue={0}
              step={0.001}
            />
            <NumberField
              name="height"
              label={t({ message: "Height (m)", context: "visit" })}
              minValue={0}
              step={0.001}
            />
          </div>
          {lines.length > 0 ? (
            <Combobox
              name="salesOrderLineId"
              label={t({ message: "Order line", context: "visit" })}
              options={lines.map((line) => ({
                value: line.id,
                label: line.description ?? line.id
              }))}
              isOptional
            />
          ) : piece?.salesOrderLineId ? (
            <Hidden name="salesOrderLineId" value={piece.salesOrderLineId} />
          ) : null}
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </VStack>
      </ModalBody>
      <ModalFooter>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          isDisabled={busy}
          onClick={onClose}
        >
          {t({ message: "Back", context: "visit" })}
        </Button>
        <Submit
          size="lg"
          isLoading={busy}
          isDisabled={busy}
          withBlocker={false}
          hideShortcutKey
        >
          {t({ message: "Save", context: "visit" })}
        </Submit>
      </ModalFooter>
    </ValidatedForm>
  );
}
