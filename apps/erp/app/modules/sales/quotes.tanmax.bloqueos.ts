// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: what blocks Aprobar (COT-D2), from the data v1 holds: the lines,
// their quantity and their prices. Not built, for lack of data in v1: the
// «no measured width» blocker (no width on a line) and the sin-plano rule.

export type BlockerLine = {
  id: string;
  sortOrder: number | null;
  quantity: readonly number[] | null;
  /** One entry per price row of the line; null is an unknown price. */
  unitPrices: readonly (number | null)[];
};

export type QuoteBlocker = {
  id: "no-lines" | "no-price" | "no-quantity";
  /** 1-based partida numbers the blocker names, in order. */
  positions: number[];
};

export const BLOCKER_MESSAGES: Record<QuoteBlocker["id"], string> = {
  "no-lines": "The quote has no partidas.",
  "no-price": "A partida has no price or a price of 0.",
  "no-quantity": "A partida has no quantity."
};

/** The blockers of a quote, empty when it can be approved. */
export function quoteBlockers(input: {
  lines: readonly BlockerLine[];
}): QuoteBlocker[] {
  if (input.lines.length === 0) return [{ id: "no-lines", positions: [] }];
  const ordered = [...input.lines].sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id.localeCompare(b.id)
  );
  const noPrice: number[] = [];
  const noQuantity: number[] = [];
  ordered.forEach((line, index) => {
    const position = index + 1;
    const priced = line.unitPrices.some(
      (price) => typeof price === "number" && price > 0
    );
    if (!priced) noPrice.push(position);
    const quantity = line.quantity?.[0];
    if (!(typeof quantity === "number" && quantity > 0)) {
      noQuantity.push(position);
    }
  });
  const blockers: QuoteBlocker[] = [];
  if (noPrice.length) blockers.push({ id: "no-price", positions: noPrice });
  if (noQuantity.length) {
    blockers.push({ id: "no-quantity", positions: noQuantity });
  }
  return blockers;
}

/** The refusal text the server returns for a list of blockers. */
export function blockersMessage(blockers: readonly QuoteBlocker[]): string {
  return blockers
    .map((b) =>
      b.positions.length
        ? `${BLOCKER_MESSAGES[b.id]} (${b.positions.join(", ")})`
        : BLOCKER_MESSAGES[b.id]
    )
    .join(" ");
}
