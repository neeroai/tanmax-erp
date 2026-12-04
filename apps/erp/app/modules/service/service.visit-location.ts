// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : null;
const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const join = (values: unknown[]): string | null =>
  values
    .map(text)
    .filter((value): value is string => value !== null)
    .join(", ") || null;

export type VisitLocationSnapshot = {
  site: string | null;
  address: string | null;
  destination: string | null;
  origin: "carbon" | "legacy";
};

/** Never substitute today's master address for an absent historical snapshot. */
export function resolveVisitLocation(
  carbonSnapshot: unknown,
  appointment: { provenance: string; legacySnapshot: unknown } | null,
  carbonDestination?: unknown
): VisitLocationSnapshot | null {
  if (appointment && appointment.provenance !== "carbon-compatibility") {
    if (appointment.provenance !== "legacy-import") return null;
    const legacy = object(appointment.legacySnapshot);
    const snapshot = object(legacy?.location_snapshot);
    if (!snapshot) {
      const destination = text(legacy?.destination);
      return destination
        ? { site: null, address: null, destination, origin: "legacy" }
        : null;
    }
    const addressObject = object(snapshot.address);
    const structured =
      addressObject &&
      join([
        addressObject.street,
        addressObject.city,
        addressObject.state,
        addressObject.postal_code
      ]);
    const fallback =
      addressObject &&
      [
        addressObject.formatted,
        addressObject.label,
        addressObject.raw_address,
        addressObject.address,
        addressObject.description,
        addressObject.legacy_text
      ]
        .map(text)
        .find(
          (value) =>
            value &&
            !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value) &&
            !/por definir/i.test(value)
        );
    return {
      site: text(snapshot.name),
      address: text(snapshot.address) ?? structured ?? fallback ?? null,
      destination: text(legacy?.destination),
      origin: "legacy"
    };
  }
  const snapshot = object(carbonSnapshot);
  if (!snapshot) {
    const destination =
      text(carbonDestination) ??
      text(object(appointment?.legacySnapshot)?.destination);
    return destination
      ? { site: null, address: null, destination, origin: "carbon" }
      : null;
  }
  return {
    site: text(snapshot.name),
    address: join([
      snapshot.addressLine1,
      snapshot.addressLine2,
      snapshot.city,
      snapshot.stateProvince,
      snapshot.postalCode
    ]),
    destination:
      text(carbonDestination) ??
      text(object(appointment?.legacySnapshot)?.destination),
    origin: "carbon"
  };
}
