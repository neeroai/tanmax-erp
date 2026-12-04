// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getDocumentType } from "@carbon/files";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DropdownMenuItem,
  Textarea
} from "@carbon/react";
import { formatDateTime } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import {
  LuFolder,
  LuSquareUser,
  LuTriangleAlert,
  LuWrench
} from "react-icons/lu";
import { Link } from "react-router";
import DocumentIcon from "~/components/DocumentIcon";
import {
  DocumentPage,
  DocumentPageHeader,
  DocumentSidebar,
  RelatedDocument,
  RelatedDocumentGroup
} from "~/components/DocumentPage";
import { useDateFormatter, usePermissions, useUser } from "~/hooks";
import { usePeople } from "~/stores";
import { path } from "~/utils/path";
import type {
  getCustomerVisitRequestOptions,
  getServiceVisit
} from "../../service.server";
import type { VisitLocationSnapshot } from "../../service.visit-location";
import {
  orderLabel,
  isVisitClosed,
  type VisitAction,
  visitActions,
  visitNeedsPieces
} from "../../service.visits";
import type {
  Crew,
  ServiceVisitDetail,
  ServiceVisitEvent,
  ServiceVisitPiece,
  VisitOrderLine
} from "../../types";
import { OfficeRescheduleDialog } from "./OfficeRescheduleDialog";
import { useVisitAction } from "./useVisitAction";
import { VisitDialog } from "./VisitDialog";
import { VisitPieces } from "./VisitPieces";
import { VisitRescheduleDialog } from "./VisitRescheduleDialog";
import {
  useVisitSlotLabels,
  useVisitStatusLabels,
  useVisitTypeName,
  VisitSignals,
  VisitStatus
} from "./VisitStatus";

type VisitRequest = {
  id: string;
  status: string;
  requestNotes: string | null;
} | null;

type VisitPageProps = {
  visit: ServiceVisitDetail;
  visitLocation: VisitLocationSnapshot | null;
  legacyChange: {
    linked: boolean;
    cancellationPending: boolean;
    reschedulePending: boolean;
  };
  cancellationCommandKey: string;
  rescheduleCommandKey: string;
  legacyBooking: NonNullable<
    Awaited<ReturnType<typeof getServiceVisit>>["data"]
  >["legacyBooking"];
  legacyPendingCrew: { id: string; name: string | null } | null;
  rescheduleOptions: Awaited<
    ReturnType<typeof getCustomerVisitRequestOptions>
  >["data"];
  pieces: ServiceVisitPiece[];
  events: ServiceVisitEvent[];
  lines: VisitOrderLine[];
  crews: Crew[];
  request: VisitRequest;
  /** This person decides visits. */
  approver: boolean;
  /** The company asks for an authorization. */
  required: boolean;
  /** This person is in the visit's crew. */
  inCrew: boolean;
  /** This person has the active Admin profile required to review. */
  canReview: boolean;
  /** Nobody in its crew has a user, so the office reports it. */
  officeReports: boolean;
  signatureUrl: string | null;
  photoUrls: string[];
  documents: { name: string; url: string }[];
  completionPolicy: {
    checklist: string[];
    before: number;
    after: number;
    general: number;
  };
  checklistMarks: { position: number; checked: boolean }[];
  categorizedPhotos: { before: string[]; after: string[]; general: string[] };
  neighbors: {
    previous: Pick<
      ServiceVisitDetail,
      "id" | "visitDate" | "slot" | "status"
    > | null;
    next: Pick<ServiceVisitDetail, "id" | "visitDate" | "slot" | "status">[];
    hasMore: boolean;
  };
};

type DialogName =
  | "notDone"
  | "cancel"
  | "reschedule"
  | "validate"
  | "return"
  | "crew";

/** One visit: where, when, who, its pieces, its decision and its log. */
export default function VisitPage({
  visit,
  visitLocation,
  legacyChange,
  cancellationCommandKey,
  rescheduleCommandKey,
  legacyBooking,
  legacyPendingCrew,
  rescheduleOptions,
  pieces,
  events,
  lines,
  crews,
  request,
  approver,
  required,
  inCrew,
  canReview,
  officeReports,
  signatureUrl,
  photoUrls,
  documents,
  completionPolicy,
  checklistMarks,
  categorizedPhotos,
  neighbors
}: VisitPageProps) {
  const { t, i18n } = useLingui();
  const permissions = usePermissions();
  const { defaults } = useUser();
  const { formatDate } = useDateFormatter();
  const slots = useVisitSlotLabels();
  const statuses = useVisitStatusLabels();
  const typeName = useVisitTypeName();
  const [people] = usePeople();
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const { fetcher, isSubmitting, refusal } = useVisitAction();

  const canEdit = permissions.has({ "service.visits": "Edit" });
  const closed = isVisitClosed(visit.status);
  const waiting = request?.status === "Pending";
  const actions = visitActions(visit);
  const needsPieces = visitNeedsPieces(
    visit.status,
    visit.type?.kind,
    pieces.length
  );
  const needsSignature =
    visit.requiresSignature &&
    ["In Progress", "To Validate"].includes(visit.status) &&
    (!visit.signaturePath || !visit.signedByName);
  const checked = new Set(
    checklistMarks.filter((mark) => mark.checked).map((mark) => mark.position)
  );
  const needsRequirements =
    ["In Progress", "To Validate"].includes(visit.status) &&
    (completionPolicy.checklist.some((_, index) => !checked.has(index)) ||
      categorizedPhotos.before.length < completionPolicy.before ||
      categorizedPhotos.after.length < completionPolicy.after ||
      categorizedPhotos.general.length < completionPolicy.general);
  const hasRequirements =
    completionPolicy.checklist.length > 0 ||
    completionPolicy.before > 0 ||
    completionPolicy.after > 0 ||
    completionPolicy.general > 0 ||
    categorizedPhotos.before.length > 0 ||
    categorizedPhotos.after.length > 0 ||
    categorizedPhotos.general.length > 0;
  const can = (action: VisitAction) => actions.includes(action);
  const reports = inCrew || (officeReports && canEdit);
  const close = () => setDialog(null);

  const send = (fields: Record<string, string>) =>
    fetcher.submit(fields, {
      method: "post",
      action: path.to.serviceVisitAction(visit.id)
    });
  const personName = (id: string) =>
    people.find((person) => person.id === id)?.name ??
    (id === "system" ? t({ message: "System", context: "visit" }) : "—");

  const day = formatDate(visit.visitDate, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
  const contact = visit.contact?.contact;

  const primary = (): ReactNode => {
    if (reports && can("start")) {
      return (
        <Button
          isDisabled={isSubmitting}
          onClick={() => send({ intent: "report", step: "start" })}
        >
          {t({ message: "Start", context: "visit" })}
        </Button>
      );
    }
    if (reports && can("arrive")) {
      return (
        <Button
          isDisabled={isSubmitting}
          onClick={() => send({ intent: "report", step: "arrive" })}
        >
          {t({ message: "Arrived", context: "visit" })}
        </Button>
      );
    }
    if (reports && can("finish")) {
      return (
        <Button
          isDisabled={isSubmitting || needsSignature || needsRequirements}
          onClick={() => send({ intent: "report", step: "finish" })}
        >
          {t({ message: "Finish", context: "visit" })}
        </Button>
      );
    }
    if (canEdit && canReview && !inCrew && can("validate")) {
      return (
        <>
          <Button variant="secondary" onClick={() => setDialog("return")}>
            {t({ message: "Send back", context: "visit" })}
          </Button>
          <Button
            isDisabled={needsPieces || needsSignature || needsRequirements}
            onClick={() => setDialog("validate")}
          >
            {t({ message: "Validate", context: "visit" })}
          </Button>
        </>
      );
    }
    if (
      canEdit &&
      can("reschedule") &&
      !legacyChange.cancellationPending &&
      !legacyChange.reschedulePending &&
      (!legacyChange.linked ||
        (legacyBooking && rescheduleOptions?.configuration))
    ) {
      return (
        <Button
          variant="secondary"
          isDisabled={waiting}
          onClick={() => setDialog("reschedule")}
        >
          {t({ message: "Reschedule", context: "visit" })}
        </Button>
      );
    }
    return null;
  };

  const menu = (
    <>
      {canEdit && !closed && !visit.customerConfirmedAt ? (
        <DropdownMenuItem onClick={() => send({ intent: "confirm" })}>
          {t({ message: "Customer confirmed", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
      {canEdit &&
      !legacyChange.linked &&
      (can("reschedule") || can("schedule")) ? (
        <DropdownMenuItem onClick={() => setDialog("crew")}>
          {t({ message: "Change crew", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
      {canEdit &&
      can("reschedule") &&
      !legacyChange.cancellationPending &&
      !legacyChange.reschedulePending &&
      (!legacyChange.linked ||
        (legacyBooking && rescheduleOptions?.configuration)) ? (
        <DropdownMenuItem
          disabled={waiting}
          onClick={() => setDialog("reschedule")}
        >
          {t({ message: "Reschedule", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
      {reports && can("notDone") ? (
        <DropdownMenuItem onClick={() => setDialog("notDone")}>
          {t({ message: "It was not done", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
      {canEdit &&
      visit.billable &&
      !visit.serviceJobId &&
      defaults?.locationId &&
      permissions.has({ "service.jobs": "Create" }) ? (
        <DropdownMenuItem
          onClick={() =>
            send({
              intent: "openJob",
              locationId: defaults.locationId as string
            })
          }
        >
          {t({ message: "Open service job", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
      {canEdit &&
      can("cancel") &&
      (!legacyChange.linked || visit.status === "Scheduled") &&
      !legacyChange.cancellationPending &&
      !legacyChange.reschedulePending ? (
        <DropdownMenuItem
          destructive
          disabled={waiting && visit.status !== "Pending"}
          onClick={() => setDialog("cancel")}
        >
          {t({ message: "Cancel visit", context: "visit" })}
        </DropdownMenuItem>
      ) : null}
    </>
  );

  return (
    <DocumentPage
      header={
        <DocumentPageHeader
          title={`${typeName(visit.type)} · ${visit.customer?.name ?? ""}`}
          status={<VisitStatus status={visit.status} />}
          meta={[
            <span key="day">{`${day} · ${slots[visit.slot]}`}</span>,
            <span key="crew">
              {visit.crew?.name ??
                legacyPendingCrew?.name ??
                t({ message: "Without crew", context: "visit" })}
            </span>
          ]}
          menuItems={closed ? undefined : menu}
          actions={primary()}
        />
      }
      sidebar={
        <DocumentSidebar
          documents={
            <RelatedDocumentGroup>
              <RelatedDocument
                to={path.to.customer(visit.customerId)}
                icon={<LuSquareUser />}
                title={visit.customer?.name ?? ""}
                description={t({ message: "Customer", context: "visit" })}
              />
              {visit.salesOrder ? (
                <RelatedDocument
                  to={path.to.salesOrderDetails(visit.salesOrder.id)}
                  icon={<LuFolder />}
                  title={orderLabel(visit.salesOrder)}
                  description={t({ message: "Order", context: "visit" })}
                />
              ) : null}
              {visit.serviceJob ? (
                <RelatedDocument
                  to={path.to.serviceJob(visit.serviceJob.id)}
                  icon={<LuWrench />}
                  title={visit.serviceJob.serviceJobId}
                  description={t({ message: "Service job", context: "visit" })}
                />
              ) : null}
            </RelatedDocumentGroup>
          }
        />
      }
    >
      {refusal ? (
        <p role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      ) : null}
      {legacyChange.cancellationPending ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message: "A cancellation request is awaiting a decision.",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {legacyChange.reschedulePending ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message: "A reschedule request is awaiting a decision.",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {canEdit &&
      can("reschedule") &&
      legacyChange.linked &&
      (!legacyBooking || !rescheduleOptions?.configuration) ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message:
                "Rescheduling is unavailable until the reservation and schedule are reconciled.",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {needsPieces ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message: "Add at least one piece before closing this visit",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {needsSignature ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message: "Add the customer signature before reporting this visit",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {needsRequirements ? (
        <Alert variant="warning">
          <LuTriangleAlert />
          <AlertDescription>
            {t({
              message:
                "Complete the checklist and required photos before reporting",
              context: "visit"
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {hasRequirements ? (
        <Card>
          <CardHeader className="border-b bg-transparent">
            <CardTitle>
              {t({ message: "Completion requirements", context: "visit" })}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            {completionPolicy.checklist.map((label, position) => (
              <label key={position} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={checked.has(position)}
                  disabled={
                    !canEdit || visit.status !== "In Progress" || isSubmitting
                  }
                  onChange={(event) =>
                    send({
                      intent: "checklist",
                      position: String(position),
                      checked: String(event.currentTarget.checked)
                    })
                  }
                />
                <span>{label}</span>
              </label>
            ))}
            {(
              [
                ["before", t({ message: "Before photos", context: "visit" })],
                ["after", t({ message: "After photos", context: "visit" })],
                ["general", t({ message: "General photos", context: "visit" })]
              ] as const
            ).map(([category, label]) => (
              <div key={category}>
                <p>
                  {label}: {categorizedPhotos[category].length}/
                  {completionPolicy[category]}
                </p>
                <div className="flex flex-wrap gap-2">
                  {categorizedPhotos[category].map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      <img
                        src={url}
                        alt={label}
                        className="h-20 w-20 rounded border object-cover"
                      />
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
      {waiting ? (
        <VisitDecision
          visitId={visit.id}
          approver={approver}
          cancelling={visit.status === "Scheduled"}
          notes={request?.requestNotes ?? null}
        />
      ) : null}

      <Card>
        <CardHeader className="border-b bg-transparent">
          <CardTitle>{t({ message: "Visit", context: "visit" })}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4 pt-4">
            <VisitSignals visit={visit} />
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Fact
                label={t({
                  message: "Site when the visit was created",
                  context: "visit"
                })}
              >
                {visitLocation?.site}
              </Fact>
              <Fact
                label={t({
                  message: "Address when the visit was created",
                  context: "visit"
                })}
              >
                {visitLocation?.address}
              </Fact>
              <Fact label={t({ message: "Destination", context: "visit" })}>
                {visitLocation?.destination}
              </Fact>
              <Fact label={t({ message: "Contact", context: "visit" })}>
                {[contact?.fullName, contact?.mobilePhone]
                  .filter(Boolean)
                  .join(" · ")}
              </Fact>
              <Fact
                label={t({ message: "Customer confirmed", context: "visit" })}
              >
                {visit.customerConfirmedAt
                  ? formatDateTime(visit.customerConfirmedAt, i18n.locale)
                  : t({ message: "Not yet", context: "visit" })}
              </Fact>
              <Fact
                label={t({
                  message: "Billed to the customer",
                  context: "visit"
                })}
              >
                {visit.billable
                  ? t({ message: "Yes", context: "visit" })
                  : t({ message: "No", context: "visit" })}
              </Fact>
              {visit.startedAt ? (
                <Fact label={t({ message: "Started", context: "visit" })}>
                  {formatDateTime(visit.startedAt, i18n.locale)}
                </Fact>
              ) : null}
              {visit.arrivedAt ? (
                <Fact label={t({ message: "Arrived", context: "visit" })}>
                  {formatDateTime(visit.arrivedAt, i18n.locale)}
                </Fact>
              ) : null}
              {visit.finishedAt ? (
                <Fact label={t({ message: "Finished", context: "visit" })}>
                  {formatDateTime(visit.finishedAt, i18n.locale)}
                </Fact>
              ) : null}
              {visit.validatedBy ? (
                <Fact label={t({ message: "Validated by", context: "visit" })}>
                  {personName(visit.validatedBy)}
                </Fact>
              ) : null}
              {visit.rating ? (
                <Fact label={t({ message: "Rating", context: "visit" })}>
                  {`${visit.rating} / 5`}
                </Fact>
              ) : null}
              {visit.comment ? (
                <Fact label={t({ message: "Comment", context: "visit" })}>
                  {visit.comment}
                </Fact>
              ) : null}
              {visit.reason ? (
                <Fact label={t({ message: "Reason", context: "visit" })}>
                  {visit.reason === "Rescheduled"
                    ? t({ message: "Rescheduled", context: "visit" })
                    : visit.reason}
                </Fact>
              ) : null}
            </dl>
            <VisitNotes
              key={visit.id}
              visitId={visit.id}
              notes={visit.notes}
              canEdit={canEdit && !closed}
            />
          </div>
        </CardContent>
      </Card>

      <VisitPieces
        visitId={visit.id}
        pieces={pieces}
        lines={lines}
        canEdit={canEdit && !closed}
      />

      {photoUrls.length > 0 || documents.length > 0 || signatureUrl ? (
        <Card>
          <CardHeader className="border-b bg-transparent">
            <CardTitle>
              {t({ message: "Evidence", context: "visit" })}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 pt-4 sm:grid-cols-4">
              {photoUrls.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  <img
                    src={url}
                    alt={t({ message: "Photo of the visit", context: "visit" })}
                    className="aspect-square w-full rounded-md border object-cover"
                  />
                </a>
              ))}
            </div>
            {documents.length > 0 ? (
              <ul className="divide-y pt-4">
                {documents.map((document) => (
                  <li key={document.url}>
                    <a
                      href={document.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-11 items-center gap-3 py-2 text-sm hover:underline"
                    >
                      <DocumentIcon type={getDocumentType(document.name)} />
                      <span className="break-all">{document.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {signatureUrl ? (
              <figure className="pt-4">
                <img
                  src={signatureUrl}
                  alt={t({ message: "Signature", context: "visit" })}
                  className="h-24 rounded-md border bg-white object-contain"
                />
                <figcaption className="pt-1 text-xs text-muted-foreground">
                  {t({ message: "Signed by", context: "visit" })}{" "}
                  {visit.signedByName ?? "—"}
                </figcaption>
              </figure>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="border-b bg-transparent">
          <CardTitle>{t({ message: "History", context: "visit" })}</CardTitle>
        </CardHeader>
        <CardContent>
          {neighbors.previous || neighbors.next.length ? (
            <div className="flex flex-col gap-2 border-b py-3 text-sm">
              {neighbors.previous ? (
                <Link
                  className="text-primary underline"
                  to={path.to.serviceVisit(neighbors.previous.id)}
                >
                  {t({ message: "Previous", context: "visit" })}:{" "}
                  {formatDate(neighbors.previous.visitDate)} ·{" "}
                  {statuses[neighbors.previous.status]}
                </Link>
              ) : null}
              {neighbors.next.map((next) => (
                <Link
                  key={next.id}
                  className="text-primary underline"
                  to={path.to.serviceVisit(next.id)}
                >
                  {t({ message: "Rescheduled", context: "visit" })}:{" "}
                  {formatDate(next.visitDate)} · {statuses[next.status]}
                </Link>
              ))}
              {neighbors.hasMore ? (
                <Link
                  className="text-primary underline"
                  to={`${path.to.serviceVisits}?${new URLSearchParams({ queue: "all", filter: `rescheduledFromId:eq:${visit.id}` })}`}
                >
                  {t({ message: "View all" })}
                </Link>
              ) : null}
            </div>
          ) : null}
          <ul className="flex flex-col divide-y">
            {[...events].reverse().map((event) => (
              <li
                key={event.id}
                className="flex min-w-0 flex-col gap-0.5 py-3 text-sm"
              >
                <span className="font-medium">{statuses[event.status]}</span>
                {event.reason ? (
                  <span className="break-words">
                    {event.reason === "Rescheduled"
                      ? t({ message: "Rescheduled", context: "visit" })
                      : event.reason}
                  </span>
                ) : null}
                {visitEventRating(event) !== null ? (
                  <span>
                    {t({ message: "Rating", context: "visit" })}:{" "}
                    {visitEventRating(event)} / 5
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  {`${formatDateTime(event.createdAt, i18n.locale)} · ${personName(event.createdBy)}`}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {legacyChange.linked &&
      legacyBooking &&
      rescheduleOptions?.configuration ? (
        <OfficeRescheduleDialog
          key={`${legacyBooking.bookingId}:${legacyBooking.version}`}
          open={dialog === "reschedule"}
          onClose={close}
          visit={visit}
          booking={legacyBooking}
          options={rescheduleOptions}
          crews={crews}
          commandKey={rescheduleCommandKey}
        />
      ) : !legacyChange.linked ? (
        <VisitRescheduleDialog
          open={dialog === "reschedule"}
          onClose={close}
          visit={visit}
          crews={crews}
          required={required}
        />
      ) : null}
      <VisitDialog
        open={dialog === "cancel"}
        onClose={close}
        visitId={visit.id}
        title={t({ message: "Cancel visit", context: "visit" })}
        text={
          (legacyChange.linked || required) && visit.status === "Scheduled"
            ? t({
                message:
                  "The visit stays as it is until the cancellation is authorized.",
                context: "visit"
              })
            : t({
                message: "The half day is free again at once.",
                context: "visit"
              })
        }
        submitLabel={t({ message: "Cancel visit", context: "visit" })}
        fields={{ intent: "cancel", idempotencyKey: cancellationCommandKey }}
        note={{
          name: "reason",
          label: t({ message: "Reason", context: "visit" }),
          required: true
        }}
        destructive
      />
      <VisitDialog
        open={dialog === "notDone"}
        onClose={close}
        visitId={visit.id}
        title={t({ message: "It was not done", context: "visit" })}
        text={t({
          message: "The visit closes. Another one can be scheduled.",
          context: "visit"
        })}
        submitLabel={t({ message: "It was not done", context: "visit" })}
        fields={{ intent: "report", step: "notDone" }}
        note={{
          name: "reason",
          label: t({ message: "Reason", context: "visit" }),
          required: true
        }}
        destructive
      />
      <VisitDialog
        open={dialog === "validate"}
        onClose={close}
        visitId={visit.id}
        title={t({ message: "Validate visit", context: "visit" })}
        text={t({
          message: "A validated visit does not change any more.",
          context: "visit"
        })}
        submitLabel={t({ message: "Validate", context: "visit" })}
        fields={{ intent: "validate", outcome: "Completed" }}
        note={{
          name: "comment",
          label: t({ message: "Comment (optional)", context: "visit" }),
          required: false
        }}
      >
        <RatingField />
      </VisitDialog>
      <VisitDialog
        open={dialog === "return"}
        onClose={close}
        visitId={visit.id}
        title={t({ message: "Send back", context: "visit" })}
        text={t({
          message: "The crew gets the visit back with your comment.",
          context: "visit"
        })}
        submitLabel={t({ message: "Send back", context: "visit" })}
        fields={{ intent: "validate", outcome: "Returned" }}
        note={{
          name: "comment",
          label: t({ message: "What is missing", context: "visit" }),
          required: true
        }}
      >
        <RatingField />
      </VisitDialog>
      <VisitDialog
        open={dialog === "crew"}
        onClose={close}
        visitId={visit.id}
        title={t({ message: "Change crew", context: "visit" })}
        submitLabel={t({ message: "Save", context: "visit" })}
        fields={{ intent: "crew" }}
      >
        <CrewField crews={crews} current={visit.crewId} />
      </VisitDialog>
    </DocumentPage>
  );
}

function visitEventRating(event: object): number | null {
  return "reviewRating" in event && typeof event.reviewRating === "number"
    ? event.reviewRating
    : null;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children || "—"}</dd>
    </div>
  );
}

/** One of a few answers; plain radios, so it reaches the form by itself. */
function Choices({
  name,
  legend,
  options,
  initial
}: {
  name: string;
  legend: string;
  options: { value: string; label: string }[];
  initial: string;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="pb-1 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:bg-accent has-[:checked]:font-medium"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              defaultChecked={option.value === initial}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function RatingField() {
  const { t } = useLingui();
  return (
    <Choices
      name="rating"
      legend={t({ message: "Rating (optional)", context: "visit" })}
      initial=""
      options={[
        {
          value: "",
          label: t({ message: "Without rating", context: "visit" })
        },
        ...["1", "2", "3", "4", "5"].map((value) => ({ value, label: value }))
      ]}
    />
  );
}

function CrewField({
  crews,
  current
}: {
  crews: Crew[];
  current: string | null;
}) {
  const { t } = useLingui();
  return (
    <Choices
      name="crewId"
      legend={t({ message: "Crew", context: "visit" })}
      initial={current ?? ""}
      options={[
        { value: "", label: t({ message: "Without crew", context: "visit" }) },
        ...crews
          .filter((crew) => crew.active || crew.id === current)
          .map((crew) => ({ value: crew.id, label: crew.name }))
      ]}
    />
  );
}

function VisitNotes({
  visitId,
  notes,
  canEdit
}: {
  visitId: string;
  notes: string | null;
  canEdit: boolean;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<{
    value: string;
    expected: string | null;
  } | null>(null);
  const clearDraft = useCallback(() => setDraft(null), []);
  const { fetcher, isSubmitting, refusal } = useVisitAction(clearDraft);
  const value = draft?.value ?? notes ?? "";
  const expected = draft ? draft.expected : notes;
  const label = t({ message: "Notes for the crew", context: "visit" });
  if (!canEdit) {
    return (
      <dl className="text-sm">
        <Fact label={label}>{notes}</Fact>
      </dl>
    );
  }
  return (
    <fetcher.Form
      method="post"
      action={path.to.serviceVisitAction(visitId)}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="intent" value="notes" />
      <input type="hidden" name="expectedNotes" value={expected ?? ""} />
      <input
        type="hidden"
        name="expectedNotesIsNull"
        value={String(expected === null)}
      />
      <label className="text-xs text-muted-foreground" htmlFor="visit-notes">
        {label}
      </label>
      <Textarea
        id="visit-notes"
        name="notes"
        rows={3}
        maxLength={2000}
        value={value}
        disabled={isSubmitting}
        onChange={(event) => {
          const next = event.target.value;
          setDraft((current) => {
            const original = current ? current.expected : notes;
            return next === (notes ?? "") && original === notes
              ? null
              : { value: next, expected: original };
          });
        }}
      />
      {refusal ? (
        <p role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      ) : null}
      {draft ? (
        <Button
          type="submit"
          className="self-start"
          isLoading={isSubmitting}
          isDisabled={isSubmitting}
        >
          {t({ message: "Save notes", context: "visit" })}
        </Button>
      ) : null}
    </fetcher.Form>
  );
}

/** What waits for an authorization, and the buttons of who decides it. */
function VisitDecision({
  visitId,
  approver,
  cancelling,
  notes
}: {
  visitId: string;
  approver: boolean;
  cancelling: boolean;
  notes: string | null;
}) {
  const { t } = useLingui();
  const { fetcher, isSubmitting, refusal } = useVisitAction();
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const send = (decision: "Approved" | "Rejected") => {
    if (decision === "Rejected" && !note.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    fetcher.submit(
      { intent: "decide", decision, notes: note.trim() },
      { method: "post", action: path.to.serviceVisitAction(visitId) }
    );
  };
  return (
    <Card className="border-amber-300">
      <CardHeader className="border-b bg-transparent">
        <CardTitle>
          {cancelling
            ? t({ message: "Cancellation to authorize", context: "visit" })
            : t({ message: "Visit to authorize", context: "visit" })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3 pt-4">
          {notes ? <p className="break-words text-sm">{notes}</p> : null}
          {approver ? (
            <>
              <Textarea
                value={note}
                disabled={isSubmitting}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                maxLength={2000}
                aria-label={t({ message: "Note", context: "visit" })}
                placeholder={t({
                  message: "Note (required to reject)",
                  context: "visit"
                })}
              />
              {missing ? (
                <p role="alert" className="text-sm text-destructive">
                  {t({ message: "Reason is required", context: "visit" })}
                </p>
              ) : null}
              {refusal ? (
                <p role="alert" className="text-sm text-destructive">
                  {refusal}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="lg"
                  isDisabled={isSubmitting}
                  isLoading={isSubmitting}
                  variant={cancelling ? "destructive" : "primary"}
                  onClick={() => send("Approved")}
                >
                  {cancelling
                    ? t({ message: "Authorize cancellation", context: "visit" })
                    : t({ message: "Authorize", context: "visit" })}
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  isDisabled={isSubmitting}
                  onClick={() => send("Rejected")}
                >
                  {t({ message: "Reject", context: "visit" })}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t({
                message: "It waits for who authorizes visits.",
                context: "visit"
              })}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
