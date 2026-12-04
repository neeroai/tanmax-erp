// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { Button, Heading, Textarea, VStack } from "@carbon/react";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useFetcher, useLoaderData } from "react-router";
import { z } from "zod";
import { Hyperlink } from "~/components";
import { useInfiniteRows } from "~/components/Table";
import { useInfiniteScroll } from "~/components/Table/useInfiniteScroll";
import { useDateFormatter, usePermissions } from "~/hooks";
import { decodeCursor, encodeCursor } from "~/utils/cursor";
import type { Handle } from "~/utils/handle";
import { listErrorPage } from "~/utils/list-registry/load.server";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg`Notice review`,
  to: path.to.serviceVisitDeliveryReviews
};

const reviewInput = z.object({
  attemptId: z.string().min(1),
  expectedVersion: z.coerce.number().int().nonnegative(),
  outcome: z.enum(["delivered", "not_sent"]),
  note: z.string().trim().min(1).max(2000)
});

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  const token = new URL(request.url).searchParams.get("after");
  const decoded = decodeCursor(token);
  if (
    token &&
    (!decoded ||
      decoded.keys.length !== 1 ||
      decoded.keys[0] !== "createdAt:desc" ||
      decoded.values.length !== 1 ||
      typeof decoded.values[0] !== "string")
  ) {
    return listErrorPage("rows");
  }
  const cursor = decoded
    ? { createdAt: decoded.values[0] as string, id: decoded.id }
    : null;
  const result = await api.service.getServiceVisitDeliveryReviews({
    limit: 100,
    cursor
  });
  if (result.error) {
    if (token) return listErrorPage("rows");
    throw redirect(
      path.to.serviceVisits,
      await flash(request, error(result.error, "Failed to load the notices"))
    );
  }
  const next = result.data.nextCursor;
  return {
    rows: result.data.rows,
    nextCursor: next
      ? encodeCursor({
          values: [next.createdAt],
          id: next.id,
          keys: ["createdAt:desc"]
        })
      : null
  };
}

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "service.visits": "Edit" });
  const raw = Object.fromEntries(await request.formData());
  const parsed = reviewInput.safeParse(raw);
  if (!parsed.success) return data({ ok: false as const }, { status: 400 });
  const result = await api.service.reviewServiceVisitDelivery(parsed.data);
  if (result.error)
    return data({ ok: false as const }, { status: result.error.status });
  return { ok: true as const };
}

type NoticeRow = Extract<
  Awaited<ReturnType<typeof loader>>,
  { rows: unknown }
>["rows"][number];

function NoticeReview({ row, canEdit }: { row: NoticeRow; canEdit: boolean }) {
  const { t } = useLingui();
  const { formatDateTime } = useDateFormatter();
  const fetcher = useFetcher<{ ok: boolean }>();
  const busy = fetcher.state !== "idle";
  const status =
    row.status === "uncertain"
      ? t`Delivery uncertain`
      : row.status === "attempting"
        ? t`Sending`
        : row.status === "not_sent"
          ? t`Not sent`
          : t`Needs setup`;
  const channels: Record<string, string> = {
    email: t`Email`,
    whatsapp: t`WhatsApp`
  };
  const channel = channels[row.channel] ?? t`Other`;
  const recipient =
    row.recipientType === "customer"
      ? t`Customer`
      : row.recipientType === "internal"
        ? t`Operations`
        : t`Other`;
  return (
    <article className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium">
          {channel} · {recipient}
        </div>
        <span className="text-sm">{status}</span>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {formatDateTime(row.createdAt)}
      </p>
      <Hyperlink to={path.to.customerVisitRequest(row.requestId)}>
        <Trans>View request</Trans>
      </Hyperlink>
      {row.status === "blocked" ? (
        <p className="mt-2 text-sm">
          <Trans>Recipient or delivery settings need attention.</Trans>
        </p>
      ) : null}
      {row.status === "uncertain" ? (
        <p className="mt-2 text-sm">
          <Trans>
            Review what happened before confirming an uncertain delivery.
          </Trans>
        </p>
      ) : null}
      {row.status === "uncertain" && canEdit ? (
        <fetcher.Form method="post" className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="attemptId" value={row.id} />
          <input type="hidden" name="expectedVersion" value={row.version} />
          <label htmlFor={`notice-note-${row.id}`} className="text-sm">
            <Trans>Review notes</Trans>
          </label>
          <Textarea
            id={`notice-note-${row.id}`}
            name="note"
            required
            maxLength={2000}
            disabled={busy}
          />
          {fetcher.data && !fetcher.data.ok ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>Couldn't save the review.</Trans>
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              name="outcome"
              value="delivered"
              isLoading={busy}
              isDisabled={busy}
            >
              <Trans>Confirm delivered</Trans>
            </Button>
            <Button
              type="submit"
              name="outcome"
              value="not_sent"
              variant="secondary"
              isLoading={busy}
              isDisabled={busy}
            >
              <Trans>Confirm not sent</Trans>
            </Button>
          </div>
        </fetcher.Form>
      ) : null}
    </article>
  );
}

export default function ServiceVisitNoticesRoute() {
  const { rows, nextCursor } = useLoaderData<typeof loader>();
  const permissions = usePermissions();
  const infinite = useInfiniteRows({
    initialRows: rows,
    infinite: { dataKey: "rows", nextCursor }
  });
  const endRef = useInfiniteScroll(infinite, { root: "auto" });
  return (
    <VStack spacing={4} className="h-full overflow-auto p-6">
      <Heading>
        <Trans>Notice review</Trans>
      </Heading>
      {!infinite.rows.length ? (
        <p>
          <Trans>No notices need review.</Trans>
        </p>
      ) : null}
      <div className="flex w-full max-w-3xl flex-col gap-3">
        {infinite.rows.map((row) => (
          <NoticeReview
            key={row.id}
            row={row}
            canEdit={permissions.has({ "service.visits": "Edit" })}
          />
        ))}
        <div ref={endRef} />
        {infinite.loadError ? (
          <div role="alert">
            <Trans>Couldn't load more rows.</Trans>{" "}
            <Button variant="secondary" onClick={infinite.retry}>
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : null}
      </div>
    </VStack>
  );
}
