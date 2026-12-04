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
  Textarea
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { useFetcher } from "react-router";
import { path } from "~/utils/path";
import { OrderConfirm } from "../SalesOrder/OrderConfirm";
import { type QuoteActionResult, useQuoteRefusal } from "./QuoteFollowUp";

/** The approver's decision on a discard request; nobody else sees it. */
export default function QuoteDiscardDecision({
  quoteId,
  reason
}: {
  quoteId: string;
  reason: string | null;
}) {
  const { t } = useLingui();
  const fetcher = useFetcher<QuoteActionResult>();
  const refusal = useQuoteRefusal(fetcher.data);
  const [notes, setNotes] = useState("");
  const [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const busy = fetcher.state !== "idle";

  const send = (decision: "Approved" | "Rejected") =>
    fetcher.submit(
      { decision, notes: notes.trim() },
      { method: "post", action: path.to.quoteDiscardDecision(quoteId) }
    );

  return (
    <Card className="border-amber-300">
      <CardHeader className="border-b bg-transparent">
        <CardTitle>
          {t({ message: "Pending your decision", context: "quote" })}
        </CardTitle>
        <CardDescription>
          {t({
            message:
              "They ask to discard this quote. Until you decide it stays valid.",
            context: "quote"
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3 pt-4">
        {reason ? <p className="break-words text-sm">{reason}</p> : null}
        <Textarea
          rows={2}
          maxLength={2000}
          value={notes}
          disabled={busy}
          aria-label={t({ message: "Note", context: "quote" })}
          placeholder={t({
            message: "Note (required to reject)",
            context: "quote"
          })}
          onChange={(event) => setNotes(event.target.value)}
        />
        {missing || refusal ? (
          <p role="alert" className="text-sm text-destructive">
            {missing
              ? t({ message: "Rejecting needs a reason", context: "quote" })
              : refusal}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            variant="destructive"
            isDisabled={busy}
            isLoading={busy}
            onClick={() => setConfirming(true)}
          >
            {t({ message: "Discard quote", context: "quote" })}
          </Button>
          <Button
            size="lg"
            variant="secondary"
            isDisabled={busy}
            onClick={() => {
              setMissing(!notes.trim());
              if (notes.trim()) send("Rejected");
            }}
          >
            {t({ message: "Reject the discard", context: "quote" })}
          </Button>
        </div>
        {confirming ? (
          <OrderConfirm
            destructive
            title={t({ message: "Discard quote", context: "quote" })}
            text={t({
              message:
                "The quote leaves the list of valid quotes. This cannot be undone.",
              context: "quote"
            })}
            confirmText={t({ message: "Discard quote", context: "quote" })}
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              setMissing(false);
              send("Approved");
            }}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
