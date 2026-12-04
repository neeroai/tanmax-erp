// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getBrowserEnv } from "@carbon/env";

/**
 * The installation's brand (BRAND_* env): each client deployment sets its own
 * name and logo, so none lives in the code. Unset, a neutral mark from the
 * app's `public/` (`brand-mark-light.svg`, `brand-mark-dark.svg`).
 */
export function brandName(): string {
  return getBrowserEnv().BRAND_NAME;
}

export function brandLogoSrc(background: "light" | "dark"): string {
  const { BRAND_LOGO_URL, BRAND_LOGO_DARK_URL } = getBrowserEnv();
  if (background === "dark")
    return BRAND_LOGO_DARK_URL || "/brand-mark-dark.svg";
  return BRAND_LOGO_URL || "/brand-mark-light.svg";
}

/** The installation's own legal/docs/academy pages; "" when it has none. */
export function brandLinks(): {
  terms: string;
  privacy: string;
  docs: string;
  academy: string;
} {
  const {
    BRAND_TERMS_URL,
    BRAND_PRIVACY_URL,
    BRAND_DOCS_URL,
    BRAND_ACADEMY_URL
  } = getBrowserEnv();
  return {
    terms: BRAND_TERMS_URL,
    privacy: BRAND_PRIVACY_URL,
    docs: BRAND_DOCS_URL,
    academy: BRAND_ACADEMY_URL
  };
}

/** Joins a base URL and a path with exactly one slash; "" when no base. */
export function joinBrandUrl(base: string, path = ""): string {
  if (!base) return "";
  if (!path) return base;
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/** A page of the installation's docs site; "" when it has none. */
export function docsUrl(path?: string): string {
  return joinBrandUrl(brandLinks().docs, path);
}

/** A page of the installation's academy; "" when it has none. */
export function academyUrl(path?: string): string {
  return joinBrandUrl(brandLinks().academy, path);
}
