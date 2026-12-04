// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error, useCarbon } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import { holdsGate } from "@carbon/database/access";
import { getDocumentType, safeStorageFileName, storage } from "@carbon/files";
import { getLogger } from "@carbon/logger";
import { useRevalidator } from "@carbon/query";
import {
  Button,
  IconButton,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  SignaturePad,
  type SignaturePadHandle,
  Textarea,
  toast,
  VStack
} from "@carbon/react";
import {
  formatQuantity,
  parseVisitCompletionPolicy,
  redirect,
  serviceVisitOrderLabel
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useLocale } from "@react-aria/i18n";
import { nanoid } from "nanoid";
import { useEffect, useId, useRef, useState } from "react";
import { LuCalendarClock, LuMapPin, LuPhone, LuTrash } from "react-icons/lu";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useFetcher, useLoaderData } from "react-router";
import { z } from "zod";
import { DateTime } from "~/components";
import FileDropzone from "~/components/FileDropzone";
import {
  useVisitSlots,
  useVisitTypeName,
  VisitStatus
} from "~/components/Visit";
import {
  WorkRecordChip,
  WorkRecordDock,
  WorkRecordPane,
  WorkRecordSection,
  WorkRecordShell,
  WorkRecordTitle
} from "~/components/WorkRecord";
import {
  addVisitPiece,
  fieldSteps,
  getCrewIdsOf,
  getRouteVisit,
  getVisitFiles,
  getVisitChecklist,
  getVisitOrderLines,
  getVisitPieces,
  removeVisitPiece,
  markVisitChecklist,
  reportVisit,
  SIGNATURE,
  signVisit,
  type VisitStep,
  visitFolder,
  visitSignaturePath,
  visitSteps
} from "~/services/visits.service";
import type { Handle } from "~/utils/handle";
import { getPrivateUrl, path } from "~/utils/path";
import { addressForMap, mapUrl, siteLine } from "~/utils/visit-location";

export const handle: Handle = {
  realtime: [
    { table: "serviceVisit", column: "id", param: "visitId" },
    { table: "serviceVisitPiece", column: "serviceVisitId", param: "visitId" },
    {
      table: "salesOrderLine",
      filter: ({ data }) =>
        data?.canReadOrderLines && data?.visit?.salesOrderId
          ? `salesOrderId=eq.${data.visit.salesOrderId}`
          : false
    }
  ]
};

const logger = getLogger("mes", "visits");

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId, permissions } = await authorize(request, {});
  const { visitId } = params;
  if (!visitId) throw new Error("Visit is required");
  const crews = await getCrewIdsOf(client, companyId);
  const visit = crews.data
    ? await getRouteVisit(client, companyId, crews.data, visitId)
    : null;
  if (!visit?.data) {
    throw redirect(
      path.to.visits,
      await flash(
        request,
        error(crews.error ?? visit?.error, "This visit is not of your crew")
      )
    );
  }
  const canReadOrderLines = holdsGate(
    permissions,
    { "sales.salesOrders": "View" },
    companyId
  );
  const [pieces, files, orderLines, marks, before, after, general] =
    await Promise.all([
      getVisitPieces(client, companyId, visitId),
      getVisitFiles(client, companyId, visitId),
      visit.data.salesOrderId && canReadOrderLines
        ? getVisitOrderLines(client, companyId, visit.data.salesOrderId)
        : null,
      getVisitChecklist(client, companyId, visitId),
      getVisitFiles(client, companyId, visitId, "before"),
      getVisitFiles(client, companyId, visitId, "after"),
      getVisitFiles(client, companyId, visitId, "general")
    ]);
  const failed =
    pieces.error ??
    files.error ??
    orderLines?.error ??
    marks.error ??
    before.error ??
    after.error ??
    general.error;
  if (failed) {
    throw redirect(
      path.to.visits,
      await flash(request, error(failed, "Failed to load the visit"))
    );
  }
  const completionPolicy = parseVisitCompletionPolicy(
    visit.data.completionPolicy
  );
  if (!completionPolicy)
    throw new Error("Invalid visit completion requirements");
  return {
    visit: visit.data,
    pieces: pieces.data ?? [],
    orderLines: orderLines?.data ?? [],
    canReadOrderLines,
    files: (files.data ?? []).filter(
      (file) => file.id !== null && file.name !== SIGNATURE
    ),
    completionPolicy,
    checklistMarks: marks.data ?? [],
    categorizedPhotos: {
      before: (before.data ?? []).filter(
        (file) =>
          file.id !== null &&
          typeof file.metadata?.mimetype === "string" &&
          file.metadata.mimetype.toLowerCase().startsWith("image/")
      ),
      after: (after.data ?? []).filter(
        (file) =>
          file.id !== null &&
          typeof file.metadata?.mimetype === "string" &&
          file.metadata.mimetype.toLowerCase().startsWith("image/")
      ),
      general: (general.data ?? []).filter(
        (file) =>
          file.id !== null &&
          typeof file.metadata?.mimetype === "string" &&
          file.metadata.mimetype.toLowerCase().startsWith("image/")
      )
    },
    companyId
  };
}

const size = z.coerce.number().positive().max(100);
const fieldAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("report"),
    step: z.enum(visitSteps),
    reason: z.string().trim().max(2000).optional()
  }),
  z.object({
    intent: z.literal("piece"),
    label: z.string().trim().min(1).max(200),
    area: z.string().trim().max(200).optional(),
    salesOrderLineId: z.string().trim().max(200).optional(),
    width: size,
    height: size
  }),
  z.object({
    intent: z.literal("removePiece"),
    pieceId: z.string().min(1),
    expectedVersion: z
      .string()
      .regex(/^(0|[1-9]\d*)$/)
      .transform(Number)
      .refine(Number.isSafeInteger)
  }),
  z.object({
    intent: z.literal("checklist"),
    position: z.coerce.number().int().min(0).max(29),
    checked: z.enum(["true", "false"])
  }),
  z.object({
    intent: z.literal("sign"),
    signedByName: z.string().trim().min(1).max(200),
    signatureToken: z.string().regex(/^[A-Za-z0-9_-]{16}$/)
  })
]);

type FieldAnswer = {
  ok: boolean;
  problem?:
    | "invalid"
    | "moved"
    | "pieceChanged"
    | "failed"
    | "signatureRequired"
    | "requirementsPending"
    | "historicalPolicyPending";
};
const answer = (problem?: FieldAnswer["problem"]) =>
  data<FieldAnswer>(problem ? { ok: false, problem } : { ok: true });

/** What the crew writes from the site. The crew is checked on every call. */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId, permissions } = await authorize(
    request,
    {}
  );
  const { visitId } = params;
  if (!visitId) return answer("invalid");
  const parsed = fieldAction.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) return answer("invalid");

  const crews = await getCrewIdsOf(client, companyId);
  if (crews.error) return answer("failed");
  const visit = await getRouteVisit(client, companyId, crews.data, visitId);
  if (visit.error) return answer("failed");
  if (!visit.data) return answer("moved");

  // The crew holds no office permission: its writes are service-role, after
  // the check above. The database still refuses what the state does not allow.
  const serviceRole = await getCarbonServiceRole();
  const input = parsed.data;
  if (input.intent === "report") {
    if (!fieldSteps(visit.data).includes(input.step)) return answer("moved");
    if (input.step === "notDone" && !input.reason) return answer("invalid");
    const moved = await reportVisit(serviceRole, {
      companyId,
      visitId,
      userId,
      from: visit.data.status,
      step: input.step,
      reason: input.reason ?? null
    });
    if (moved.error)
      return answer(
        moved.error.message.includes("VISIT_SIGNATURE_REQUIRED")
          ? "signatureRequired"
          : moved.error.message.includes("VISIT_HISTORICAL_POLICY_PENDING")
            ? "historicalPolicyPending"
            : moved.error.message.includes("VISIT_REQUIREMENTS_PENDING")
              ? "requirementsPending"
              : "failed"
      );
    return answer(moved.data ? undefined : "moved");
  }
  if (visit.data.status !== "In Progress") return answer("moved");
  if (input.intent === "piece" && input.salesOrderLineId) {
    if (
      !visit.data.salesOrderId ||
      !holdsGate(permissions, { "sales.salesOrders": "View" }, companyId)
    )
      return answer("invalid");
    const line = await client
      .from("salesOrderLine")
      .select("id")
      .eq("id", input.salesOrderLineId)
      .eq("companyId", companyId)
      .eq("salesOrderId", visit.data.salesOrderId)
      .maybeSingle();
    if (line.error) return answer("failed");
    if (!line.data) return answer("invalid");
  }
  if (input.intent === "checklist") {
    const marked = await markVisitChecklist(serviceRole, {
      companyId,
      visitId,
      userId,
      position: input.position,
      checked: input.checked === "true"
    });
    return answer(
      marked.error ? "failed" : marked.data === false ? "moved" : undefined
    );
  }
  if (input.intent === "sign") {
    const signaturePath = visitSignaturePath(
      companyId,
      visitId,
      input.signatureToken
    );
    try {
      const exists = await storage(client)
        .company(companyId)
        .exists(signaturePath);
      if (exists.error) {
        logger.error("Failed to verify a visit signature", {
          companyId,
          visitId
        });
        return answer("failed");
      }
      if (!exists.data) return answer("failed");
    } catch {
      logger.error("Failed to verify a visit signature", {
        companyId,
        visitId
      });
      return answer("failed");
    }
    const signed = await signVisit(serviceRole, {
      companyId,
      visitId,
      userId,
      signedByName: input.signedByName,
      signatureToken: input.signatureToken
    });
    if (signed.error) return answer("failed");
    return answer(signed.data ? undefined : "moved");
  }
  if (input.intent === "piece") {
    const written = await addVisitPiece(serviceRole, {
      companyId,
      visitId,
      userId,
      label: input.label,
      area: input.area || null,
      salesOrderLineId: input.salesOrderLineId || null,
      width: input.width,
      height: input.height
    });
    return answer(
      written.error ? "failed" : written.data === false ? "moved" : undefined
    );
  }
  const removed = await removeVisitPiece(serviceRole, {
    companyId,
    visitId,
    userId,
    pieceId: input.pieceId,
    expectedVersion: input.expectedVersion
  });
  return answer(
    removed.error ? "failed" : removed.data ? undefined : "pieceChanged"
  );
}

/** Posts one action of the visit and says why it was refused. */
function useFieldAction(
  visitId: string,
  onDone?: () => void,
  onSettled?: () => void
) {
  const { t } = useLingui();
  const fetcher = useFetcher<typeof action>();
  const done = useRef(onDone);
  const settled = useRef(onSettled);
  const handled = useRef<unknown>(null);
  const pending = useRef(false);
  const [processed, setProcessed] = useState<unknown>(null);
  done.current = onDone;
  settled.current = onSettled;
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (handled.current === fetcher.data) return;
    handled.current = fetcher.data;
    pending.current = false;
    setProcessed(fetcher.data);
    if (fetcher.data.ok) {
      done.current?.();
      settled.current?.();
      return;
    }
    const messages = {
      invalid: t({ message: "Check the fields", context: "visit" }),
      moved: t({
        message: "The visit is no longer in that state. Reload the page",
        context: "visit"
      }),
      pieceChanged: t({
        message: "The piece changed. Reload it before trying again",
        context: "visit"
      }),
      signatureRequired: t({
        message: "Add the customer signature before reporting this visit",
        context: "visit"
      }),
      requirementsPending: t({
        message: "Complete the checklist and required photos before reporting",
        context: "visit"
      }),
      historicalPolicyPending: t({
        message:
          "This imported visit needs its historical requirements reconciled before reporting",
        context: "visit"
      }),
      failed: t({ message: "It was not saved. Try again", context: "visit" })
    };
    toast.error(messages[fetcher.data.problem ?? "failed"]);
    settled.current?.();
  }, [fetcher.state, fetcher.data, t]);
  return {
    isSubmitting:
      fetcher.state !== "idle" ||
      (!!fetcher.data && processed !== fetcher.data),
    isPending: () => pending.current,
    submit: (fields: Record<string, string>) => {
      if (pending.current) return;
      pending.current = true;
      const failed = () => {
        pending.current = false;
        toast.error(
          t({ message: "It was not saved. Try again", context: "visit" })
        );
        settled.current?.();
      };
      try {
        void Promise.resolve(
          fetcher.submit(fields, {
            method: "post",
            action: path.to.visit(visitId)
          })
        ).catch(failed);
      } catch {
        failed();
      }
    }
  };
}

const meters = (value: number) => formatQuantity(Number(value), "en-US");

type Piece = Awaited<ReturnType<typeof loader>>["pieces"][number];
type OrderLine = Awaited<ReturnType<typeof loader>>["orderLines"][number];

function PiecesSection({
  visitId,
  pieces,
  orderLines,
  isOpen
}: {
  visitId: string;
  pieces: Piece[];
  orderLines: OrderLine[];
  isOpen: boolean;
}) {
  const { t } = useLingui();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const add = useFieldAction(visitId, () => form.current?.reset());
  const remove = useFieldAction(visitId);
  const lineNames = new Map(
    orderLines.map((line) => [line.id, line.description])
  );
  const fields = [
    { name: "label", label: t({ message: "Piece", context: "visit" }) },
    { name: "area", label: t({ message: "Area", context: "visit" }) },
    { name: "width", label: t({ message: "Width (m)", context: "visit" }) },
    { name: "height", label: t({ message: "Height (m)", context: "visit" }) }
  ];
  return (
    <WorkRecordSection title={t({ message: "Pieces", context: "visit" })}>
      {pieces.length === 0 ? (
        <span className="text-sm text-muted-foreground">
          {t({ message: "No pieces yet", context: "visit" })}
        </span>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {pieces.map((piece) => (
            <li key={piece.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium">
                  {piece.label}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {[
                    piece.area,
                    piece.salesOrderLineId
                      ? lineNames.get(piece.salesOrderLineId)
                      : null,
                    `${meters(piece.width)} × ${meters(piece.height)} m`
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {isOpen ? (
                <IconButton
                  aria-label={`${t({ message: "Remove", context: "visit" })}: ${piece.label}`}
                  size="lg"
                  variant="ghost"
                  icon={<LuTrash className="size-4" />}
                  isDisabled={remove.isSubmitting}
                  onClick={() =>
                    remove.submit({
                      intent: "removePiece",
                      pieceId: piece.id,
                      expectedVersion: String(piece.version)
                    })
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {isOpen ? (
        <form
          ref={form}
          className="grid grid-cols-2 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            add.submit({
              intent: "piece",
              salesOrderLineId: String(values.get("salesOrderLineId") ?? ""),
              ...Object.fromEntries(
                fields.map((field) => [
                  field.name,
                  String(values.get(field.name) ?? "").trim()
                ])
              )
            });
          }}
        >
          {fields.map((field) => {
            const isSize = field.name === "width" || field.name === "height";
            return (
              <label
                key={field.name}
                htmlFor={`${id}-${field.name}`}
                className="flex min-w-0 flex-col gap-1 text-sm"
              >
                {field.label}
                <Input
                  id={`${id}-${field.name}`}
                  name={field.name}
                  required={field.name !== "area"}
                  type={isSize ? "number" : "text"}
                  isDisabled={add.isSubmitting}
                  step={isSize ? "0.001" : undefined}
                  min={isSize ? "0.001" : undefined}
                  inputMode={isSize ? "decimal" : undefined}
                />
              </label>
            );
          })}
          {orderLines.length > 0 ? (
            <label className="col-span-2 flex flex-col gap-1 text-sm">
              {t({ message: "Order line", context: "visit" })}
              <select
                name="salesOrderLineId"
                disabled={add.isSubmitting}
                className="min-h-11 rounded border px-2"
              >
                <option value="">
                  {t({ message: "No order line", context: "visit" })}
                </option>
                {orderLines.map((line) => (
                  <option key={line.id} value={line.id}>
                    {line.description || line.id}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button
            type="submit"
            size="lg"
            variant="secondary"
            className="col-span-2"
            isDisabled={add.isSubmitting}
          >
            {t({ message: "Add piece", context: "visit" })}
          </Button>
        </form>
      ) : null}
    </WorkRecordSection>
  );
}

function PhotosSection({
  visitId,
  companyId,
  files,
  categorizedPhotos,
  completionPolicy,
  isOpen
}: {
  visitId: string;
  companyId: string;
  files: Awaited<ReturnType<typeof loader>>["files"];
  categorizedPhotos: Awaited<ReturnType<typeof loader>>["categorizedPhotos"];
  completionPolicy: Awaited<ReturnType<typeof loader>>["completionPolicy"];
  isOpen: boolean;
}) {
  const { t } = useLingui();
  const { carbon } = useCarbon();
  const revalidator = useRevalidator();
  const [isUploading, setIsUploading] = useState(false);
  const [category, setCategory] = useState<
    "before" | "after" | "general" | "other"
  >("general");

  const onDrop = async (accepted: File[]) => {
    if (accepted.length === 0 || !carbon) return;
    setIsUploading(true);
    try {
      for (const file of accepted) {
        if (category !== "other" && !file.type.startsWith("image/")) {
          toast.error(
            t({
              message: "Choose an image for the photo requirement",
              context: "visit"
            })
          );
          continue;
        }
        const safeName = safeStorageFileName(file.name) ?? "photo";
        const upload = await storage(carbon)
          .company(companyId)
          .upload(
            `${visitFolder(companyId, visitId)}${category === "other" ? "" : `/evidence/${category}`}/${nanoid(6)}-${safeName}`,
            file,
            { cacheControl: `${12 * 60 * 60}` }
          );
        if (upload.error) {
          toast.error(
            t({
              message: "The photo was not saved. Try again",
              context: "visit"
            })
          );
        }
      }
    } catch {
      toast.error(
        t({ message: "The photo was not saved. Try again", context: "visit" })
      );
    } finally {
      setIsUploading(false);
      revalidator.revalidate();
    }
  };

  return (
    <WorkRecordSection title={t({ message: "Photos", context: "visit" })}>
      {files.length === 0 ? (
        <span className="text-sm text-muted-foreground">
          {t({ message: "No photos yet", context: "visit" })}
        </span>
      ) : (
        <div className="grid grid-cols-3 gap-2 lg:grid-cols-4">
          {files.map((file) => {
            const url = getPrivateUrl(
              `${visitFolder(companyId, visitId)}/${file.name}`
            );
            return (
              <a
                key={file.id ?? file.name}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="overflow-hidden rounded-lg border border-border"
              >
                {getDocumentType(file.name) === "Image" ? (
                  <img
                    src={url}
                    alt={file.name}
                    className="aspect-square w-full object-cover"
                  />
                ) : (
                  <span className="flex aspect-square items-center justify-center break-all p-2 text-xs text-muted-foreground">
                    {file.name}
                  </span>
                )}
              </a>
            );
          })}
        </div>
      )}
      {(["before", "after", "general"] as const).map((group) => {
        const label =
          group === "before"
            ? t({ message: "Before photos", context: "visit" })
            : group === "after"
              ? t({ message: "After photos", context: "visit" })
              : t({ message: "General photos", context: "visit" });
        const items = categorizedPhotos[group];
        const count = items.filter(
          (file) =>
            typeof file.metadata?.mimetype === "string" &&
            file.metadata.mimetype.toLowerCase().startsWith("image/")
        ).length;
        return (
          <div key={group} className="space-y-2">
            <p className="text-sm">
              {label}: {count}/{completionPolicy[group]}
            </p>
            <div className="grid grid-cols-3 gap-2 lg:grid-cols-4">
              {items.map((file) => (
                <a
                  key={file.id ?? file.name}
                  href={getPrivateUrl(
                    `${visitFolder(companyId, visitId)}/evidence/${group}/${file.name}`
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="overflow-hidden rounded-lg border"
                >
                  <img
                    src={getPrivateUrl(
                      `${visitFolder(companyId, visitId)}/evidence/${group}/${file.name}`
                    )}
                    alt={file.name}
                    className="aspect-square w-full object-cover"
                  />
                </a>
              ))}
            </div>
          </div>
        );
      })}
      {isOpen ? (
        <label className="flex flex-col gap-1 text-sm">
          {t({ message: "Evidence category", context: "visit" })}
          <select
            value={category}
            onChange={(event) =>
              setCategory(event.target.value as typeof category)
            }
            disabled={isUploading}
            className="min-h-11 rounded border px-2"
          >
            <option value="before">
              {t({ message: "Before photos", context: "visit" })}
            </option>
            <option value="after">
              {t({ message: "After photos", context: "visit" })}
            </option>
            <option value="general">
              {t({ message: "General photos", context: "visit" })}
            </option>
            <option value="other">
              {t({ message: "Other documents", context: "visit" })}
            </option>
          </select>
        </label>
      ) : null}
      {isOpen && !isUploading ? <FileDropzone onDrop={onDrop} /> : null}
    </WorkRecordSection>
  );
}

function ChecklistSection({
  visitId,
  items,
  marks,
  isOpen
}: {
  visitId: string;
  items: string[];
  marks: { position: number; checked: boolean }[];
  isOpen: boolean;
}) {
  const { t } = useLingui();
  const revalidator = useRevalidator();
  const action = useFieldAction(visitId, () => revalidator.revalidate());
  if (items.length === 0) return null;
  return (
    <WorkRecordSection title={t({ message: "Checklist", context: "visit" })}>
      {items.map((item, position) => (
        <label key={position} className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={marks.some(
              (mark) => mark.position === position && mark.checked
            )}
            disabled={!isOpen || action.isSubmitting}
            onChange={(event) =>
              action.submit({
                intent: "checklist",
                position: String(position),
                checked: String(event.currentTarget.checked)
              })
            }
          />
          <span>{item}</span>
        </label>
      ))}
    </WorkRecordSection>
  );
}

function useMountedSignature() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

function SignatureSection({
  visitId,
  companyId,
  signature,
  isOpen
}: {
  visitId: string;
  companyId: string;
  signature: { path: string | null; name: string | null };
  isOpen: boolean;
}) {
  const { t } = useLingui();
  const id = useId();
  const { carbon } = useCarbon();
  const pad = useRef<SignaturePadHandle>(null);
  const [name, setName] = useState("");
  const [isEmpty, setIsEmpty] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const mounted = useMountedSignature();
  const finish = () => {
    saving.current = false;
    setIsSaving(false);
  };
  const sign = useFieldAction(visitId, undefined, finish);

  const save = async () => {
    if (!pad.current || !carbon || saving.current) return;
    saving.current = true;
    setIsSaving(true);
    try {
      const signatureToken = nanoid(16);
      const signatureImage = await pad.current.toBlob();
      if (!mounted.current) {
        toast.error(
          t({ message: "It was not saved. Try again", context: "visit" })
        );
        return;
      }
      const upload = await storage(carbon)
        .company(companyId)
        .upload(
          visitSignaturePath(companyId, visitId, signatureToken),
          signatureImage,
          { contentType: "image/png", cacheControl: "0", upsert: false }
        );
      if (upload.error) {
        toast.error(
          t({ message: "It was not saved. Try again", context: "visit" })
        );
        if (mounted.current) finish();
        return;
      }
      if (!mounted.current) {
        toast.error(
          t({ message: "It was not saved. Try again", context: "visit" })
        );
        return;
      }
      sign.submit({
        intent: "sign",
        signedByName: name.trim(),
        signatureToken
      });
    } catch {
      toast.error(
        t({ message: "It was not saved. Try again", context: "visit" })
      );
      if (mounted.current) finish();
    }
  };

  return (
    <WorkRecordSection
      title={t({ message: "Customer signature", context: "visit" })}
    >
      {signature.path ? (
        <figure className="flex flex-col gap-2 rounded-lg border p-3">
          <img
            src={getPrivateUrl(signature.path)}
            alt={t({ message: "Customer signature", context: "visit" })}
            className="max-h-40 self-start bg-white"
          />
          <figcaption className="text-sm">{signature.name}</figcaption>
        </figure>
      ) : isOpen ? (
        <div className="flex flex-col gap-3">
          <label htmlFor={`${id}-name`} className="flex flex-col gap-1 text-sm">
            {t({ message: "Who signs", context: "visit" })}
            <Input
              id={`${id}-name`}
              value={name}
              isDisabled={isSaving || sign.isSubmitting}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <SignaturePad
            ref={pad}
            onChange={setIsEmpty}
            disabled={isSaving || sign.isSubmitting}
          />
          <Button
            size="lg"
            variant="secondary"
            isDisabled={
              isEmpty || !name.trim() || isSaving || sign.isSubmitting
            }
            onClick={save}
          >
            {t({ message: "Save signature", context: "visit" })}
          </Button>
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">
          {t({ message: "Not signed", context: "visit" })}
        </span>
      )}
    </WorkRecordSection>
  );
}

export default function VisitRoute() {
  const { t } = useLingui();
  const { locale } = useLocale();
  const {
    visit,
    pieces,
    orderLines,
    canReadOrderLines,
    files,
    companyId,
    completionPolicy,
    checklistMarks,
    categorizedPhotos
  } = useLoaderData<typeof loader>();
  const slots = useVisitSlots();
  const typeName = useVisitTypeName();
  const [tab, setTab] = useState("details");
  const [isNotDone, setIsNotDone] = useState(false);
  const [reason, setReason] = useState("");
  const report = useFieldAction(visit.id, () => setIsNotDone(false));

  const steps = fieldSteps(visit);
  const isOpen = visit.status === "In Progress";
  const site = siteLine(visit.location);
  const address = addressForMap(visit.location);
  const siteName = visit.location?.name?.trim();
  const contact = visit.contact?.contact;
  const stepLabels: Record<VisitStep, string> = {
    start: t({ message: "On my way", context: "visit" }),
    arrive: t({ message: "I arrived", context: "visit" }),
    finish: t({ message: "Finish visit", context: "visit" }),
    notDone: t({ message: "Could not be done", context: "visit" })
  };
  const main = steps.find((step) => step !== "notDone");
  const actions = (
    <div className="flex w-full flex-col gap-2">
      {main ? (
        <Button
          size="lg"
          className="w-full"
          isDisabled={report.isSubmitting}
          onClick={() => report.submit({ intent: "report", step: main })}
        >
          {stepLabels[main]}
        </Button>
      ) : null}
      {steps.includes("notDone") ? (
        <Button
          size="lg"
          variant="secondary"
          className="w-full"
          isDisabled={report.isSubmitting}
          onClick={() => setIsNotDone(true)}
        >
          {stepLabels.notDone}
        </Button>
      ) : null}
    </div>
  );

  return (
    <>
      <WorkRecordShell
        recordId={typeName(visit.type)}
        back={{
          to: path.to.visits,
          label: t({ message: "My route", context: "visit" })
        }}
        tabs={[
          {
            value: "details",
            label: t({ message: "Details", context: "visit" })
          },
          {
            value: "evidence",
            label: t({ message: "Evidence", context: "visit" })
          }
        ]}
        tab={tab}
        onTabChange={setTab}
        chips={
          <>
            <VisitStatus status={visit.status} />
            <WorkRecordChip icon={<LuCalendarClock />}>
              <DateTime value={visit.visitDate} variant="date" />
              {` · ${slots[visit.slot]}`}
            </WorkRecordChip>
          </>
        }
        dock={
          <WorkRecordDock
            properties={[]}
            actions={actions}
            compactActions={actions}
          />
        }
      >
        <WorkRecordPane value="details">
          <WorkRecordTitle
            title={visit.customer?.name}
            subtitle={[
              typeName(visit.type),
              serviceVisitOrderLabel(visit.salesOrder)
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <VStack spacing={2} className="items-start text-base">
            {siteName && siteName !== site ? <span>{siteName}</span> : null}
            {address ? (
              <a
                href={mapUrl(address)}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-11 items-center gap-2 break-words underline"
              >
                <LuMapPin className="size-4 shrink-0" />
                {address}
              </a>
            ) : site ? (
              <span className="break-words">{site}</span>
            ) : null}
            {contact?.fullName ? <span>{contact.fullName}</span> : null}
            {contact?.mobilePhone ? (
              <a
                href={`tel:${contact.mobilePhone}`}
                className="flex min-h-11 items-center gap-2 underline"
              >
                <LuPhone className="size-4 shrink-0" />
                {contact.mobilePhone}
              </a>
            ) : null}
            {visit.comment && isOpen ? (
              <p className="whitespace-pre-wrap rounded-lg border border-destructive/40 p-3">
                {visit.comment}
              </p>
            ) : null}
            {visit.notes ? (
              <p className="whitespace-pre-wrap">{visit.notes}</p>
            ) : null}
          </VStack>
          {visit.salesOrderId ? (
            <WorkRecordSection
              title={t({ message: "Order lines", context: "visit" })}
            >
              {!canReadOrderLines ? (
                <span className="text-sm text-muted-foreground">
                  {t({
                    message: "Order lines are not available to your account",
                    context: "visit"
                  })}
                </span>
              ) : orderLines.length === 0 ? (
                <span className="text-sm text-muted-foreground">
                  {t({ message: "No order lines available", context: "visit" })}
                </span>
              ) : (
                <ul className="flex flex-col divide-y rounded-lg border">
                  {orderLines.map((line) => (
                    <li key={line.id} className="break-words px-3 py-2 text-sm">
                      <span>{line.description?.trim() || "—"}</span>
                      {line.saleQuantity !== null ? (
                        <span className="block text-muted-foreground">
                          {`${t`Quantity`}: ${formatQuantity(line.saleQuantity, locale)}`}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </WorkRecordSection>
          ) : null}
          <PiecesSection
            visitId={visit.id}
            pieces={pieces}
            orderLines={orderLines}
            isOpen={isOpen}
          />
        </WorkRecordPane>
        <WorkRecordPane key={visit.id} value="evidence" forceMount>
          <ChecklistSection
            visitId={visit.id}
            items={completionPolicy.checklist}
            marks={checklistMarks}
            isOpen={isOpen}
          />
          <PhotosSection
            visitId={visit.id}
            companyId={companyId}
            files={files}
            categorizedPhotos={categorizedPhotos}
            completionPolicy={completionPolicy}
            isOpen={isOpen}
          />
          <SignatureSection
            visitId={visit.id}
            companyId={companyId}
            signature={{ path: visit.signaturePath, name: visit.signedByName }}
            isOpen={isOpen}
          />
        </WorkRecordPane>
      </WorkRecordShell>
      <Modal
        open={isNotDone}
        onOpenChange={
          report.isSubmitting
            ? undefined
            : (open) => {
                if (open || !report.isPending()) setIsNotDone(open);
              }
        }
      >
        <ModalContent>
          <ModalHeader>
            <ModalTitle>{stepLabels.notDone}</ModalTitle>
          </ModalHeader>
          <ModalBody>
            <label className="flex flex-col gap-1 text-sm">
              {t({ message: "Reason", context: "visit" })}
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={report.isSubmitting}
              />
            </label>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="secondary"
              isDisabled={report.isSubmitting}
              onClick={() => {
                if (!report.isPending()) setIsNotDone(false);
              }}
            >
              {t({ message: "Back", context: "visit" })}
            </Button>
            <Button
              isDisabled={!reason.trim() || report.isSubmitting}
              onClick={() =>
                report.submit({
                  intent: "report",
                  step: "notDone",
                  reason: reason.trim()
                })
              }
            >
              {t({ message: "Save", context: "visit" })}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}
