// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

export type VideoType = "loom" | "youtube";

export type TrainingVideo = {
  title: string;
  description: string;
  videoUrl: string;
  videoType: VideoType;
  academyUrl?: string;
};

/**
 * Central training config: submodule key → video data.
 * This is the ONLY place you need to edit to add/change training content.
 * Empty: the upstream videos and Academy courses carry the Carbon brand, which
 * this product never shows. Add the product's own videos here.
 */
export const trainingConfig: Record<string, TrainingVideo> = {};

/**
 * Maps pathname prefixes → submodule keys.
 * Each submodule can have multiple prefixes (list page + detail page).
 */
const routeToSubmodule: Array<{ prefixes: string[]; key: string }> = [
  { prefixes: ["/x/sales/quotes", "/x/quote/"], key: "quotes" },
  { prefixes: ["/x/sales/orders", "/x/sales-order/"], key: "salesOrders" },
  {
    prefixes: ["/x/sales/invoices", "/x/sales-invoice/"],
    key: "salesInvoices"
  },
  { prefixes: ["/x/production/jobs", "/x/job/"], key: "jobs" },
  {
    prefixes: ["/x/purchasing/suppliers", "/x/supplier/"],
    key: "suppliers"
  },
  {
    prefixes: ["/x/purchasing/orders", "/x/purchase-order/"],
    key: "purchaseOrders"
  },
  { prefixes: ["/x/items/parts", "/x/part/"], key: "parts" },
  {
    prefixes: [
      "/x/inventory/receipts",
      "/x/inventory/shipments",
      "/x/inventory/inventory",
      "/x/inventory/stock-transfers",
      "/x/receipt/",
      "/x/shipment/",
      "/x/stock-transfer/"
    ],
    key: "inventory"
  },
  {
    prefixes: ["/x/quality/issues", "/x/quality/actions", "/x/issue/"],
    key: "quality"
  }
];

/** Resolves current pathname to a TrainingVideo (or null). */
export function getTrainingForPath(_pathname: string): TrainingVideo | null {
  // Tanmax v1: Carbon Academy training videos are off.
  return null;
}

/** Returns submodule key for localStorage dismiss tracking. */
export function getTrainingKey(pathname: string): string | null {
  for (const { prefixes, key } of routeToSubmodule) {
    if (prefixes.some((p) => pathname.startsWith(p))) {
      return key;
    }
  }
  return null;
}

/** Converts a share URL to an embeddable iframe URL. */
export function getVideoEmbedUrl(
  videoUrl: string,
  videoType: VideoType
): string {
  if (videoType === "loom") {
    const match = videoUrl.match(/loom\.com\/share\/([a-zA-Z0-9]+)/);
    return match
      ? `https://www.loom.com/embed/${match[1]}?hideEmbedTopBar=true`
      : videoUrl;
  }
  if (videoType === "youtube") {
    const match = videoUrl.match(
      /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]+)/
    );
    return match ? `https://www.youtube.com/embed/${match[1]}` : videoUrl;
  }
  return videoUrl;
}
