// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useRevalidator } from "@carbon/query";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Textarea
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState, useSyncExternalStore } from "react";
import {
  DISCARD_MOTIVES,
  type DiscardMotive,
  discardReason
} from "~/modules/sales/quotes.tanmax.descarte";
import { path } from "~/utils/path";

const AT_LEAST_640 = "(min-width: 640px)";

/** Requesting a discard is not offered below 640 px (COT-E11, COT-J1). */
export function useCanRequestDiscard(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(AT_LEAST_640);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(AT_LEAST_640).matches,
    () => false
  );
}

/**
 * Asks one reason and posts one Discard Requested per quote (COT-E3, COT-E11).
 * It only requests: the holder of «autoriza» decides elsewhere. The quotes
 * that fail are handed back so a bulk bar keeps them selected.
 */
export default function DiscardRequestDialog({
  quoteIds,
  open,
  onClose,
  onFailed
}: {
  quoteIds: string[];
  open: boolean;
  onClose: () => void;
  /** The ids whose request did not go through. */
  onFailed?: (quoteIds: string[]) => void;
}) {
  const { t } = useLingui();
  const revalidator = useRevalidator();
  const [motive, setMotive] = useState<DiscardMotive | "">("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);

  const trimmed = motive ? discardReason(motive, note) : null;
  const count = quoteIds.length;
  const failedCount = failed.length;

  const submit = async () => {
    if (!trimmed || saving) return;
    setSaving(true);
    const notDone: string[] = [];
    for (const quoteId of quoteIds) {
      const body = new FormData();
      body.set("status", "Discard Requested");
      body.set("reason", trimmed);
      body.set("format", "json");
      try {
        const response = await fetch(path.to.quoteStatus(quoteId), {
          method: "POST",
          body
        });
        const result = (await response.json()) as { ok?: boolean };
        if (!response.ok || result.ok !== true) notDone.push(quoteId);
      } catch {
        notDone.push(quoteId);
      }
    }
    setSaving(false);
    setFailed(notDone);
    onFailed?.(notDone);
    revalidator.revalidate();
    if (notDone.length === 0) {
      setMotive("");
      setNote("");
      onClose();
    }
  };

  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>
            {count > 1
              ? t({
                  message: `Request discard of ${count} quotes`,
                  context: "quote"
                })
              : t({ message: "Request discard", context: "quote" })}
          </ModalTitle>
        </ModalHeader>
        <ModalBody>
          <div className="flex min-w-0 flex-col gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {t({ message: "Reason", context: "quote" })}
              <select
                autoFocus
                required
                className="h-10 rounded-md border bg-background px-2"
                value={motive}
                onChange={(e) =>
                  setMotive(e.target.value as DiscardMotive | "")
                }
              >
                <option value="">
                  {t({ message: "Choose a reason", context: "quote" })}
                </option>
                {DISCARD_MOTIVES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              {t({ message: "Note (optional)", context: "quote" })}
              <Textarea
                rows={3}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          {failed.length > 0 ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {t({
                message: `${failedCount} could not be requested and stay selected`,
                context: "quote"
              })}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={onClose} isDisabled={saving}>
            {t({ message: "Cancel", context: "quote" })}
          </Button>
          <Button
            variant="destructive"
            isDisabled={!trimmed}
            isLoading={saving}
            onClick={submit}
          >
            {t({ message: "Request discard", context: "quote" })}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
