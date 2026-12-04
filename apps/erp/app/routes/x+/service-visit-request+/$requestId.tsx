// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { validationError, validator } from "@carbon/form";
import { Button, Heading, Textarea, VStack } from "@carbon/react";
import { formatDateTimeInZone, redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useFetcher, useFetchers, useLoaderData } from "react-router";
import { z } from "zod";
import { Hyperlink } from "~/components";
import { usePermissions } from "~/hooks";
import {
  requestScheduleInput,
  resolveVisitRequestLocationFormValidator,
  scheduleVisitRequestFormValidator,
  visitFailure
} from "~/modules/service/service.visits";
import RequestScheduling from "~/modules/service/ui/Visits/RequestScheduling";
import { useSubmissionGuard } from "~/modules/service/ui/Visits/useSubmissionGuard";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`Request`,
  to: path.to.customerVisitRequests
};

const decisionInput = z
  .object({
    expectedVersion: z.coerce.number().int().nonnegative(),
    idempotencyKey: z.string().min(8).max(200),
    to: z.enum(["under_review", "rejected"]),
    reason: z.string().trim().max(2000)
  })
  .refine((input) => input.to !== "rejected" || input.reason.length > 0);

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  if (!params.requestId) throw new Response("Not found", { status: 404 });
  const result = await api.service.getCustomerVisitRequest({
    requestId: params.requestId
  });
  if (result.error) {
    if (result.error.status === 404)
      throw new Response("Not found", { status: 404 });
    throw redirect(
      path.to.customerVisitRequests,
      await flash(request, error(result.error, "Failed to load the request"))
    );
  }
  const [options, locations, crews, orders, changeAuthority] =
    await Promise.all([
      api.service.getCustomerVisitRequestOptions({}),
      api.service.getCustomerVisitRequestLocations({
        requestId: params.requestId
      }),
      api.service.getCrews({}),
      api.service.getVisitOrders({ customerId: result.data.customerId }),
      result.data.requestType === "initial" || !result.data.legacyMapped
        ? Promise.resolve(null)
        : api.service.getLegacyChangeDecisionAuthority({})
    ]);
  const failed =
    options.error ?? locations.error ?? crews.error ?? orders.error;
  if (failed)
    throw redirect(
      path.to.customerVisitRequests,
      await flash(request, error(failed, "Failed to load the request"))
    );
  return {
    visitRequest: result.data,
    commandKey: crypto.randomUUID(),
    options: options.data!,
    locations: locations.data!,
    crews: crews.data ?? [],
    orders: orders.data ?? [],
    canDecideChange:
      !result.data.legacyMapped || changeAuthority?.data?.allowed === true
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "service.visits": "Edit" });
  if (!params.requestId) throw new Response("Not found", { status: 404 });
  const formData = await request.formData();
  const intent = formData.get("intent");
  if (intent === "approve-cancellation") {
    const parsed = z
      .object({
        expectedVersion: z.coerce.number().int().nonnegative(),
        expectedBookingVersion: z.coerce.number().int().nonnegative(),
        idempotencyKey: z.string().min(8).max(200)
      })
      .safeParse(Object.fromEntries(formData));
    if (!parsed.success) return data({ ok: false as const }, { status: 400 });
    const result = await api.service.approveCustomerVisitCancellation({
      requestId: params.requestId,
      ...parsed.data,
      reason: null
    });
    return result.error
      ? data({ ok: false as const }, { status: result.error.status })
      : { ok: true as const };
  }
  if (intent === "resolve") {
    const parsed = await validator(
      resolveVisitRequestLocationFormValidator
    ).validate(formData);
    if (parsed.error) return validationError(parsed.error);
    const result = await api.service.resolveVisitRequestLocation({
      requestId: params.requestId,
      customerLocationId: parsed.data.customerLocationId,
      expectedVersion: parsed.data.expectedVersion,
      idempotencyKey: parsed.data.idempotencyKey
    });
    return result.error
      ? data(visitFailure(result.error.message), {
          status: result.error.status
        })
      : { ok: true as const };
  }
  if (intent === "schedule") {
    const parsed = await validator(scheduleVisitRequestFormValidator).validate(
      formData
    );
    if (parsed.error) return validationError(parsed.error);
    const [requestRecord, options] = await Promise.all([
      api.service.getCustomerVisitRequest({ requestId: params.requestId }),
      api.service.getCustomerVisitRequestOptions({ limit: 1 })
    ]);
    if (requestRecord.error || options.error || !options.data.configuration)
      return data(visitFailure(""), { status: 422 });
    const input = requestScheduleInput(
      params.requestId,
      parsed.data,
      options.data.configuration,
      requestRecord.data
    );
    if (!input) return data(visitFailure(""), { status: 422 });
    if (
      requestRecord.data.requestType === "reschedule" &&
      parsed.data.expectedBookingVersion === undefined
    )
      return data(visitFailure(""), { status: 422 });
    const result =
      requestRecord.data.requestType === "reschedule"
        ? await api.service.rescheduleCustomerVisit({
            ...input,
            expectedBookingVersion: parsed.data.expectedBookingVersion!
          })
        : await api.service.convertCustomerVisitRequest(input);
    return result.error
      ? data(visitFailure(result.error.message), {
          status: result.error.status
        })
      : { ok: true as const };
  }
  const parsed = decisionInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return data({ ok: false as const }, { status: 400 });
  const result = await api.service.triageCustomerVisitRequest({
    requestId: params.requestId,
    expectedVersion: parsed.data.expectedVersion,
    idempotencyKey: parsed.data.idempotencyKey,
    to: parsed.data.to,
    reason: parsed.data.to === "rejected" ? parsed.data.reason : null
  });
  if (result.error)
    return data({ ok: false as const }, { status: result.error.status });
  return { ok: true as const };
}

export default function CustomerVisitRequestRoute() {
  const {
    visitRequest,
    commandKey,
    options,
    locations,
    crews,
    orders,
    canDecideChange
  } = useLoaderData<typeof loader>();
  const { t, i18n } = useLingui();
  const permissions = usePermissions();
  const fetcher = useFetcher<{ ok: boolean }>();
  const submitting = useFetchers().some(
    (item) =>
      item.state !== "idle" &&
      item.formAction === path.to.customerVisitRequest(visitRequest.id)
  );
  const decisionGuard = useSubmissionGuard(false, submitting);
  const busy = submitting || decisionGuard.guarded || fetcher.state !== "idle";
  const draft = z
    .object({ name: z.string(), address: z.string() })
    .safeParse(visitRequest.locationDraft);
  const editable =
    permissions.has({ "service.visits": "Edit" }) &&
    ["submitted", "under_review"].includes(visitRequest.status);
  const canDecide = visitRequest.requestType === "initial" || canDecideChange;
  const statuses: Record<string, string> = {
    submitted: t`Submitted`,
    under_review: t`Under review`,
    accepted: t`Accepted`,
    converted: t`Converted`,
    rejected: t`Rejected`,
    withdrawn: t`Withdrawn`,
    expired: t`Expired`
  };
  return (
    <VStack spacing={4} className="h-full overflow-auto p-6">
      <div className="flex w-full max-w-3xl flex-col gap-4">
        <Hyperlink to={path.to.customerVisitRequests}>
          <Trans>Requests</Trans>
        </Hyperlink>
        <Heading>
          <Trans>Request</Trans>
        </Heading>
        <div className="rounded-lg border p-4">
          <p className="font-medium">
            {visitRequest.customerName} · {visitRequest.visitTypeName}
          </p>
          <p>{statuses[visitRequest.status] ?? visitRequest.status}</p>
          <p className="mt-2 whitespace-pre-wrap">{visitRequest.description}</p>
          {visitRequest.customerLocationName ? (
            <p>{visitRequest.customerLocationName}</p>
          ) : draft.success ? (
            <p>
              {draft.data.name} · {draft.data.address}
            </p>
          ) : null}
          {visitRequest.reason ? (
            <p className="mt-2 whitespace-pre-wrap">{visitRequest.reason}</p>
          ) : null}
          {visitRequest.resultVisitId ? (
            <Hyperlink to={path.to.serviceVisit(visitRequest.resultVisitId)}>
              <Trans context="visit">View visit</Trans>
            </Hyperlink>
          ) : null}
        </div>
        <div className="rounded-lg border p-4">
          <h2 className="font-medium">
            <Trans>Preferred times</Trans>
          </h2>
          {visitRequest.windows.length ? (
            <ul className="mt-2 space-y-1">
              {visitRequest.windows.map((window) => (
                <li key={window.rank}>
                  {formatDateTimeInZone(
                    window.startsAt,
                    window.timezone,
                    i18n.locale
                  )}{" "}
                  –{" "}
                  {formatDateTimeInZone(
                    window.endsAt,
                    window.timezone,
                    i18n.locale
                  )}{" "}
                  ({window.timezone})
                </li>
              ))}
            </ul>
          ) : (
            <p>
              <Trans>No preferred times</Trans>
            </p>
          )}
        </div>
        {canDecide &&
        (visitRequest.requestType === "initial" ||
          (visitRequest.requestType === "reschedule" &&
            visitRequest.bookingVersion !== null &&
            visitRequest.status !== "accepted")) &&
        permissions.has({ "service.visits": "Edit" }) &&
        ["submitted", "under_review", "accepted"].includes(
          visitRequest.status
        ) ? (
          <RequestScheduling
            key={visitRequest.id}
            request={visitRequest}
            commandKey={commandKey}
            options={options}
            locations={locations}
            crews={crews}
            orders={orders}
          />
        ) : null}
        {editable && (canDecide || visitRequest.status === "submitted") ? (
          <fetcher.Form
            method="post"
            className="flex flex-col gap-3 rounded-lg border p-4"
            onSubmitCapture={(event) => {
              if (decisionGuard.pendingRef.current || busy) {
                event.preventDefault();
                event.stopPropagation();
              } else decisionGuard.begin();
            }}
          >
            <p className="text-sm text-muted-foreground">
              <Trans>Customer notices require delivery setup.</Trans>
            </p>
            <input
              type="hidden"
              name="expectedVersion"
              value={visitRequest.version}
            />
            <input type="hidden" name="idempotencyKey" value={commandKey} />
            <label htmlFor="request-reason">
              <Trans>Reason</Trans>
            </label>
            <Textarea
              id="request-reason"
              name="reason"
              maxLength={2000}
              disabled={busy}
            />
            <p className="text-sm text-muted-foreground">
              <Trans>A reason is required to reject a request.</Trans>
            </p>
            {fetcher.data && !fetcher.data.ok ? (
              <p role="alert">
                <Trans>
                  Couldn't update the request. Check the reason and try again.
                </Trans>
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {visitRequest.status === "submitted" ? (
                <Button
                  type="submit"
                  name="to"
                  value="under_review"
                  isLoading={busy}
                  isDisabled={busy}
                >
                  <Trans>Mark under review</Trans>
                </Button>
              ) : null}
              {canDecide ? (
                <Button
                  type="submit"
                  name="to"
                  value="rejected"
                  variant="secondary"
                  isLoading={busy}
                  isDisabled={busy}
                >
                  <Trans>Reject</Trans>
                </Button>
              ) : null}
            </div>
          </fetcher.Form>
        ) : null}
        {editable &&
        canDecide &&
        visitRequest.requestType === "cancellation" &&
        visitRequest.bookingVersion !== null ? (
          <fetcher.Form
            method="post"
            className="rounded-lg border p-4"
            onSubmitCapture={(event) => {
              if (decisionGuard.pendingRef.current || busy) {
                event.preventDefault();
                event.stopPropagation();
              } else decisionGuard.begin();
            }}
          >
            <input type="hidden" name="intent" value="approve-cancellation" />
            <input
              type="hidden"
              name="expectedVersion"
              value={visitRequest.version}
            />
            <input
              type="hidden"
              name="expectedBookingVersion"
              value={visitRequest.bookingVersion}
            />
            <input type="hidden" name="idempotencyKey" value={commandKey} />
            <Button type="submit" isLoading={busy} isDisabled={busy}>
              <Trans>Approve cancellation</Trans>
            </Button>
            {fetcher.data && !fetcher.data.ok ? (
              <p role="alert">
                <Trans>Could not approve the cancellation.</Trans>
              </p>
            ) : null}
          </fetcher.Form>
        ) : null}
      </div>
    </VStack>
  );
}
