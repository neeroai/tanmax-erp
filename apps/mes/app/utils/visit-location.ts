// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

type Address = {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  stateProvince: string | null;
  postalCode: string | null;
};

type Location = { name: string | null; address: Address | null } | null;

function addressLine(address: Address | null): string {
  if (!address) return "";
  return [
    address.addressLine1,
    address.addressLine2,
    address.city,
    address.stateProvince,
    address.postalCode
  ]
    .map((value) => value?.trim())
    .filter(Boolean)
    .join(", ");
}

/** A site's address on one line, or its name when it has none. */
export function siteLine(location: Location): string {
  return location ? addressLine(location.address) || location.name || "" : "";
}

/** A name or locality alone does not identify a destination to navigate to. */
export function addressForMap(location: Location): string | null {
  if (!location?.address?.addressLine1?.trim()) return null;
  return addressLine(location.address);
}

export const mapUrl = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
