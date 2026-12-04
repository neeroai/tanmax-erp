// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Textarea,
  useViewport
} from "@carbon/react";
import { formatDate, formatDateTime } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { path } from "~/utils/path";
import {
  FOLLOW_UP_STATUSES,
  type FollowUpRow,
  quoteRefusal,
  type QuoteRefusalCode
} from "../../quotes.tanmax.seguimiento";

export type QuoteActionResult =
  | { ok: true }
  | { ok: false; code: QuoteRefusalCode | null };

/** The words of a refused quote action, or null. */
export function useQuoteRefusal(result: QuoteActionResult | undefined) {
  const { t } = useLingui();
  if (!result || result.ok) return null;
  return result.code
    ? t(quoteRefusal[result.code])
    : t({ message: "The action could not be completed", context: "quote" });
}

export type QuoteFollowUpEntry = FollowUpRow & {
  id: string;
  createdBy: string;
  createdAt: string;
};

/** Was it received, doubts and expected close date, with the folio's history. */
export default function QuoteFollowUp({
  quoteId,
  status,
  isCurrentRevision,
  entries,
  names
}: {
  quoteId: string;
  status: string;
  isCurrentRevision: boolean;
  entries: QuoteFollowUpEntry[];
  names: Record<string, string>;
}) {
  const { t } = useLingui();
  const { isPhone } = useViewport();
  const fetcher = useFetcher<QuoteActionResult>();
  const refusal = useQuoteRefusal(fetcher.data);
  const [received, setReceived] = useState("");
  const [doubts, setDoubts] = useState("");
  const [closeDate, setCloseDate] = useState("");
  const busy = fetcher.state !== "idle";
  const canRecord =
    FOLLOW_UP_STATUSES.includes(status) && isCurrentRevision && !isPhone;

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data?.ok) return;
    setReceived("");
    setDoubts("");
    setCloseDate("");
  }, [fetcher.state, fetcher.data]);

  if (!canRecord && entries.length === 0) return null;

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>{t({ message: "Follow-up", context: "quote" })}</CardTitle>
        <CardDescription>
          {t({
            message: "Kept by folio: it stays when a new revision is issued.",
            context: "quote"
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-4">
        {canRecord ? (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {t({ message: "Was it received?", context: "quote" })}
              <select
                className="h-10 rounded-md border bg-background px-2"
                value={received}
                disabled={busy}
                onChange={(event) => setReceived(event.target.value)}
              >
                <option value="">
                  {t({ message: "No data", context: "quote" })}
                </option>
                <option value="yes">
                  {t({ message: "Yes", context: "quote" })}
                </option>
                <option value="no">
                  {t({ message: "No", context: "quote" })}
                </option>
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {t({ message: "Expected close date", context: "quote" })}
              <Input
                type="date"
                value={closeDate}
                disabled={busy}
                onChange={(event) => setCloseDate(event.target.value)}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm sm:col-span-2">
              {t({ message: "Customer's doubts", context: "quote" })}
              <Textarea
                rows={2}
                maxLength={2000}
                value={doubts}
                disabled={busy}
                onChange={(event) => setDoubts(event.target.value)}
              />
            </label>
            {refusal ? (
              <p
                role="alert"
                className="text-sm text-destructive sm:col-span-2"
              >
                {refusal}
              </p>
            ) : null}
            <div className="sm:col-span-2">
              <Button
                variant="secondary"
                size="lg"
                isLoading={busy}
                isDisabled={busy || (!received && !doubts.trim() && !closeDate)}
                onClick={() =>
                  fetcher.submit(
                    { received, doubts, expectedCloseDate: closeDate },
                    { method: "post", action: path.to.quoteFollowUp(quoteId) }
                  )
                }
              >
                {t({ message: "Record follow-up", context: "quote" })}
              </Button>
            </div>
          </div>
        ) : null}
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t({ message: "No follow-up recorded yet", context: "quote" })}
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {entries.map((entry) => {
              const closes = entry.expectedCloseDate
                ? formatDate(entry.expectedCloseDate, undefined, "es-MX")
                : null;
              return (
                <li
                  key={entry.id}
                  className="flex min-w-0 flex-col gap-0.5 py-2 text-sm"
                >
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(entry.createdAt, "es-MX")} ·{" "}
                    {names[entry.createdBy] || "—"}
                  </span>
                  {entry.received === null ? null : (
                    <span>
                      {entry.received
                        ? t({ message: "Received: yes", context: "quote" })
                        : t({ message: "Received: no", context: "quote" })}
                    </span>
                  )}
                  {closes ? (
                    <span>
                      {t({
                        message: `Expected close: ${closes}`,
                        context: "quote"
                      })}
                    </span>
                  ) : null}
                  {entry.doubts ? (
                    <span className="whitespace-pre-line break-words">
                      {entry.doubts}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
