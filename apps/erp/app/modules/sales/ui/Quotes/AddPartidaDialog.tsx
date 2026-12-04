// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Combobox,
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";
import { useItems } from "~/stores";
import { path } from "~/utils/path";

/**
 * «+ Agregar producto ⌘K»: picks an item and adds it as a line with quantity 1.
 * The row shows up when the quote data revalidates after the action.
 */
export default function AddPartidaDialog({
  quoteId,
  editable,
  tax
}: {
  quoteId: string;
  editable: boolean;
  tax: { taxPercent: number; taxCodeId?: string };
}) {
  const { t } = useLingui();
  const [items] = useItems();
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const [open, setOpen] = useState(false);

  const options = useMemo(
    () =>
      items
        .filter((item) => item.active)
        .map((item) => ({
          value: item.id,
          label: item.readableIdWithRevision,
          helper: item.name
        })),
    [items]
  );

  // ⌘K / Ctrl+K opens the picker while the page has focus.
  useEffect(() => {
    if (!editable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok === true) setOpen(false);
  }, [fetcher.state, fetcher.data]);

  const saving = fetcher.state !== "idle";

  // A quote past review has no add-product link.
  if (!editable) return null;

  return (
    <>
      <button
        type="button"
        disabled={!editable}
        onClick={() => setOpen(true)}
        className="mt-3 flex items-center gap-2 text-sm text-muted-foreground enabled:hover:text-foreground disabled:cursor-not-allowed"
      >
        {t({ message: "+ Add product", context: "quote" })}
        <kbd className="rounded border px-1 text-xs">⌘K</kbd>
      </button>
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent>
          <ModalHeader>
            <ModalTitle>
              {t({ message: "Add product", context: "quote" })}
            </ModalTitle>
          </ModalHeader>
          <ModalBody>
            <Combobox
              options={options}
              isReadOnly={saving}
              placeholder={t({ message: "Search a product", context: "quote" })}
              onChange={(itemId) => {
                if (!itemId || saving) return;
                fetcher.submit(
                  {
                    itemId,
                    taxPercent: String(tax.taxPercent),
                    taxCodeId: tax.taxCodeId ?? ""
                  },
                  { method: "post", action: path.to.newQuotePartida(quoteId) }
                );
              }}
            />
            {fetcher.data?.ok === false ? (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {t({ message: "Could not add the product", context: "quote" })}
              </p>
            ) : null}
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
