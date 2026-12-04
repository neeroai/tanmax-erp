// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Badge, BadgeCloseButton } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";
import { uniqueAddresses } from "../../inbox.utils";

const looksLikeEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** Email addresses as chips: Enter, comma, space or leaving the field adds the typed one. */
export default function AddressField({
  label,
  values,
  onChange,
  suggestions = []
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  /** Addresses offered while typing (up to 6 matches, none already chosen). */
  suggestions?: string[];
}) {
  const { t } = useLingui();
  const listId = useId();
  const [draft, setDraft] = useState("");
  const typing = draft.trim().toLowerCase();
  const matches = typing
    ? suggestions
        .filter(
          (address) =>
            address.toLowerCase().includes(typing) &&
            !values.some((v) => v.toLowerCase() === address.toLowerCase())
        )
        .slice(0, 6)
    : [];
  const commit = () => {
    const typed = draft
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (typed.length > 0) onChange(uniqueAddresses([...values, ...typed]));
    setDraft("");
  };
  return (
    <div className="flex items-start gap-2 text-sm">
      <span className="w-10 shrink-0 pt-1.5 text-muted-foreground">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {values.map((address) => (
          <Badge
            key={address}
            variant={looksLikeEmail(address) ? "gray" : "red"}
          >
            {address}
            <BadgeCloseButton
              aria-label={t`Remove ${address}`}
              onClick={() => onChange(values.filter((v) => v !== address))}
            />
          </Badge>
        ))}
        <input
          aria-label={label}
          list={listId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "," || e.key === " ") {
              if (draft.trim()) {
                e.preventDefault();
                commit();
              }
            } else if (e.key === "Backspace" && !draft && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          className="min-w-32 flex-1 bg-transparent py-1 outline-none max-md:text-base"
        />
        <datalist id={listId}>
          {matches.map((address) => (
            <option key={address} value={address} />
          ))}
        </datalist>
      </div>
    </div>
  );
}
