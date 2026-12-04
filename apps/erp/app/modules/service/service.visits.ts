// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// What a service visit accepts and how its states read. The rules themselves
// live in the database (20261202150130_service-visits.sql).

import {
  getDayOfWeek,
  parseAbsolute,
  parseDate,
  parseDateTime,
  toZoned
} from "@internationalized/date";
import { msg } from "@lingui/core/macro";
import { z } from "zod";
import { zfd } from "zod-form-data";

export const visitKinds = [
  "Measurement",
  "Installation",
  "Service",
  "Delivery",
  "Pickup"
] as const;
export type VisitKind = (typeof visitKinds)[number];

export const visitSlots = ["Morning", "Afternoon", "Day"] as const;
export type VisitSlot = (typeof visitSlots)[number];

export const visitStatuses = [
  "Pending",
  "Scheduled",
  "In Progress",
  "To Validate",
  "Completed",
  "Not Done",
  "Cancelled"
] as const;

const requestTimezone = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });

const requestWindow = z
  .strictObject({
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    timezone: requestTimezone,
    rank: z.number().int().min(1).max(3)
  })
  .refine((value) => {
    try {
      return (
        parseAbsolute(value.endsAt, "UTC").compare(
          parseAbsolute(value.startsAt, "UTC")
        ) > 0
      );
    } catch {
      return false;
    }
  });

/** Validated internal request. External identifiers must be mapped before use. */
export const legacyCustomerVisitRequestValidator = z
  .strictObject({
    visitTypeId: z.string().min(1),
    customerLocationId: z.string().min(1).nullable(),
    locationDraft: z
      .strictObject({
        name: z.string().trim().min(1).max(500),
        address: z.string().trim().min(1).max(500),
        timezone: requestTimezone,
        contactName: z.string().trim().max(200).nullable().optional(),
        contactPhone: z.string().trim().max(80).nullable().optional()
      })
      .nullable(),
    customerContactId: z.string().min(1).nullable(),
    salesOrderId: z.string().min(1).nullable(),
    quoteId: z.string().min(1).nullable(),
    description: z.string().trim().min(1).max(500),
    preferredWindows: z.array(requestWindow).min(1).max(3),
    sourceRef: z.string().trim().min(1).max(200).nullable(),
    idempotencyKey: z.string().trim().min(8).max(200),
    context: z.record(z.string(), z.unknown())
  })
  .superRefine((request, ctx) => {
    if (
      (request.customerLocationId === null) ===
      (request.locationDraft === null)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["locationDraft"],
        message: "Choose one location"
      });
    }
    const ranks = request.preferredWindows.map((window) => window.rank);
    if (new Set(ranks).size !== ranks.length) {
      ctx.addIssue({
        code: "custom",
        path: ["preferredWindows"],
        message: "Ranks must be unique"
      });
    }
  });

/** The legacy HTTP boundary accepts source identifiers, never Carbon IDs. */
export const legacyExternalCustomerVisitRequestValidator = z
  .strictObject({
    type: z.enum([
      "toma_de_medidas",
      "instalacion",
      "servicio",
      "entrega",
      "recoleccion"
    ]),
    companyId: z.uuid().transform((v) => v.toLowerCase()),
    worksiteId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .nullable(),
    locationDraft: z
      .strictObject({
        name: z.string().trim().min(1).max(500),
        address: z.string().trim().min(1).max(500),
        timezone: requestTimezone,
        contactName: z.string().trim().max(200).nullable().optional(),
        contactPhone: z.string().trim().max(80).nullable().optional()
      })
      .nullable()
      .optional(),
    contactId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .nullable()
      .optional(),
    orderId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .nullable()
      .optional(),
    quoteId: z
      .uuid()
      .transform((v) => v.toLowerCase())
      .nullable()
      .optional(),
    description: z.string().trim().min(1).max(500),
    preferredWindows: z.array(requestWindow).min(1).max(3),
    source: z.enum(["customer", "admin", "integration"]).default("customer"),
    sourceRef: z.string().trim().min(1).max(200).nullable().optional(),
    idempotencyKey: z.string().trim().min(8).max(200),
    context: z.record(z.string(), z.unknown()).optional()
  })
  .superRefine((value, ctx) => {
    if ((value.worksiteId === null) === (value.locationDraft == null)) {
      ctx.addIssue({
        code: "custom",
        path: ["locationDraft"],
        message: "Choose one location"
      });
    }
    const ranks = value.preferredWindows.map((window) => window.rank);
    if (new Set(ranks).size !== ranks.length)
      ctx.addIssue({
        code: "custom",
        path: ["preferredWindows"],
        message: "Ranks must be unique"
      });
  });

export type LegacyCustomerVisitRequest = z.infer<
  typeof legacyCustomerVisitRequestValidator
>;

/** A change expresses intent; it does not move or cancel the reservation. */
export const legacyCustomerVisitChangeValidator = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("reschedule"),
      bookingId: z.uuid().transform((value) => value.toLowerCase()),
      reason: z.string().trim().min(1).max(500),
      preferredWindows: z.array(requestWindow).min(1).max(3),
      idempotencyKey: z.string().trim().min(8).max(200)
    }),
    z.strictObject({
      kind: z.literal("cancellation"),
      bookingId: z.uuid().transform((value) => value.toLowerCase()),
      reason: z.string().trim().min(1).max(500),
      idempotencyKey: z.string().trim().min(8).max(200)
    })
  ])
  .superRefine((input, ctx) => {
    if (input.kind !== "reschedule") return;
    const ranks = input.preferredWindows.map((entry) => entry.rank);
    if (new Set(ranks).size !== ranks.length)
      ctx.addIssue({
        code: "custom",
        path: ["preferredWindows"],
        message: "Ranks must be unique"
      });
  });

export const customerVisitRequestDecisionValidator = z
  .strictObject({
    requestId: z.string().min(1),
    expectedVersion: z.number().int().nonnegative(),
    to: z.enum(["under_review", "rejected", "withdrawn"]),
    reason: z.string().trim().max(2000).nullable(),
    idempotencyKey: z.string().trim().min(8).max(200)
  })
  .refine((input) => input.to === "under_review" || !!input.reason);

export const approveCustomerCancellationValidator = z.strictObject({
  requestId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  expectedBookingVersion: z.number().int().nonnegative(),
  reason: z.string().trim().max(2000).nullable(),
  idempotencyKey: z.string().trim().min(8).max(200)
});

export const resolveCustomerVisitRequestSiteValidator = z.strictObject({
  requestId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
  customerLocationId: z.string().min(1),
  idempotencyKey: z.string().trim().min(8).max(200)
});

export const legacyVisitIdentityReconciliationValidator = z.strictObject({
  legacyCompanyId: z.uuid().transform((value) => value.toLowerCase()),
  legacyUserId: z.uuid().transform((value) => value.toLowerCase()),
  legacyClientId: z.uuid().transform((value) => value.toLowerCase()),
  customerId: z.string().min(1),
  userId: z.string().min(1)
});

export const legacyVisitReferenceReconciliationValidator = z
  .strictObject({
    legacyCompanyId: z.uuid().transform((value) => value.toLowerCase()),
    referenceType: z.enum([
      "location",
      "contact",
      "order",
      "quote",
      "visitType"
    ]),
    externalId: z.string().trim().min(1).max(200),
    targetId: z.string().min(1)
  })
  .superRefine((input, ctx) => {
    if (
      input.referenceType !== "visitType" &&
      !z.uuid().safeParse(input.externalId).success
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["externalId"],
        message: "Invalid external identifier"
      });
    }
  });

export const legacyVisitResourceReconciliationValidator = z.strictObject({
  legacyCompanyId: z.uuid().transform((value) => value.toLowerCase()),
  externalId: z.uuid().transform((value) => value.toLowerCase()),
  targetId: z.string().min(1)
});

export const legacyVisitReservationReconciliationValidator = z.strictObject({
  legacyCompanyId: z.uuid().transform((value) => value.toLowerCase()),
  reservationId: z.uuid().transform((value) => value.toLowerCase()),
  visitId: z.string().min(1),
  expectedVersion: z.number().int().nonnegative()
});

export const legacyVisitCoverageValidator = z.strictObject({
  legacyCompanyId: z.uuid().transform((value) => value.toLowerCase())
});

// A single embedded source read supplies the reservation and all assignments.
// The cap fails closed before PostgREST's default 1,000-row embed limit.
export const legacyReservationSnapshotValidator = z.object({
  id: z.uuid(),
  cita_id: z.uuid(),
  status: z.enum([
    "tentative",
    "scheduled",
    "dispatched",
    "traveling",
    "on_site",
    "completed",
    "cancelled",
    "no_show",
    "rescheduled",
    "expired"
  ]),
  slot: z.string().min(1),
  timezone: requestTimezone,
  hold_expires_at: z.string().nullable(),
  replaces_booking_id: z.uuid().nullable(),
  successors: z.array(z.object({ id: z.uuid() })).max(999),
  successorCount: z
    .array(z.object({ count: z.number().int().nonnegative() }))
    .length(1),
  assignmentCount: z
    .array(z.object({ count: z.number().int().nonnegative() }))
    .length(1),
  version: z.number().int().nonnegative(),
  created_at: z.string(),
  citas: z.object({
    id: z.uuid(),
    empresa_id: z.uuid(),
    obra_id: z.uuid().nullable(),
    tipo_code: z.string().nullable(),
    pedido_id: z.uuid().nullable(),
    cotizacion_id: z.uuid().nullable(),
    title: z.string().nullable(),
    instructions: z.string().nullable(),
    destination: z.string().nullable(),
    required_date: z.string().nullable(),
    location_snapshot: z.unknown(),
    version: z.number().int().nonnegative()
  }),
  cita_asignaciones: z
    .array(
      z.object({
        id: z.uuid(),
        resource_id: z.uuid(),
        role: z.string().min(1),
        is_primary: z.boolean(),
        slot: z.string().min(1),
        blocks_capacity: z.boolean(),
        created_at: z.string(),
        recursos_agendables: z.object({
          id: z.uuid(),
          empresa_id: z.uuid().nullable(),
          kind: z.enum([
            "person",
            "crew",
            "contractor",
            "vehicle",
            "equipment",
            "facility"
          ]),
          external_ref: z.string().nullable(),
          display_name: z.string(),
          active: z.boolean(),
          metadata: z.unknown()
        })
      })
    )
    .max(999)
});

export const resolveVisitRequestLocationFormValidator = z.object({
  intent: z.literal("resolve"),
  expectedVersion: zfd.numeric(z.number().int().nonnegative()),
  idempotencyKey: z.string().min(8).max(200),
  customerLocationId: z.string().min(1)
});

export const scheduleVisitRequestFormValidator = z
  .object({
    intent: z.literal("schedule"),
    expectedVersion: zfd.numeric(z.number().int().nonnegative()),
    expectedBookingVersion: zfd.numeric(
      z.number().int().nonnegative().optional()
    ),
    idempotencyKey: z.string().min(8).max(200),
    requiredDate: z.iso.date(),
    slot: z.enum(visitSlots),
    holdExpiresAt: z.string().min(1),
    resourceIds: z.array(z.uuid()).min(1).max(20),
    primaryResourceId: z.uuid(),
    crewId: zfd.text(z.string().optional()),
    orderId: zfd.text(z.string().optional()),
    title: z.string().trim().min(1).max(500),
    instructions: zfd.text(z.string().trim().max(2000).optional()),
    destination: zfd.text(z.string().trim().max(2000).optional())
  })
  .refine((value) => value.resourceIds.includes(value.primaryResourceId), {
    path: ["primaryResourceId"]
  });

export const officeVisitRescheduleFormValidator = z
  .object({
    intent: z.literal("office-reschedule"),
    bookingId: z.uuid(),
    expectedBookingVersion: zfd.numeric(z.number().int().nonnegative()),
    idempotencyKey: z.string().min(8).max(200),
    requiredDate: z.iso.date(),
    slot: z.enum(visitSlots),
    holdExpiresAt: z.string().min(1),
    resourceIds: z.array(z.uuid()).min(1).max(20),
    primaryResourceId: z.uuid(),
    crewId: zfd.text(z.string().optional()),
    reason: z.string().trim().min(1).max(500)
  })
  .refine((value) => value.resourceIds.includes(value.primaryResourceId), {
    path: ["primaryResourceId"]
  });

/** Resolve a wall-clock value without silently moving a DST gap or fold. */
export function requestWallTimeInstant(
  value: string,
  timezone: string
): string | null {
  try {
    return toZoned(parseDateTime(value), timezone, "reject").toAbsoluteString();
  } catch {
    return null;
  }
}

/** Exact configured wall-clock boundaries, rejecting DST gaps and ambiguities. */
export function requestSlotInstants(
  date: string,
  slot: VisitSlot,
  configuration: {
    timezone: string;
    morningStart: string;
    morningEnd: string;
    afternoonStart: string;
    afternoonEnd: string;
    dayStart: string;
    dayEnd: string;
  }
): { startsAt: string; endsAt: string } | null {
  const [start, end] =
    slot === "Morning"
      ? [configuration.morningStart, configuration.morningEnd]
      : slot === "Afternoon"
        ? [configuration.afternoonStart, configuration.afternoonEnd]
        : [configuration.dayStart, configuration.dayEnd];
  try {
    const startsAt = toZoned(
      parseDateTime(`${date}T${start}`),
      configuration.timezone,
      "reject"
    ).toAbsoluteString();
    const endsAt = toZoned(
      parseDateTime(`${date}T${end}`),
      configuration.timezone,
      "reject"
    ).toAbsoluteString();
    return parseAbsolute(startsAt, "UTC").compare(
      parseAbsolute(endsAt, "UTC")
    ) < 0
      ? { startsAt, endsAt }
      : null;
  } catch {
    return null;
  }
}

/** Build the authoritative service input after Carbon form validation. */
export function requestScheduleInput(
  requestId: string,
  form: z.output<typeof scheduleVisitRequestFormValidator>,
  configuration: Parameters<typeof requestSlotInstants>[2],
  request: { salesOrderId: string | null; quoteId: string | null }
) {
  const instants = requestSlotInstants(
    form.requiredDate,
    form.slot,
    configuration
  );
  const holdExpiresAt = requestWallTimeInstant(
    form.holdExpiresAt,
    configuration.timezone
  );
  if (!instants || !holdExpiresAt) return null;
  return {
    requestId,
    expectedVersion: form.expectedVersion,
    idempotencyKey: form.idempotencyKey,
    requiredDate: form.requiredDate,
    ...instants,
    holdExpiresAt,
    timezone: configuration.timezone,
    resourceIds: [
      form.primaryResourceId,
      ...form.resourceIds.filter((id) => id !== form.primaryResourceId)
    ],
    crewId: form.crewId ?? null,
    orderId: form.orderId ?? request.salesOrderId,
    quoteId: request.quoteId,
    title: form.title,
    instructions: form.instructions ?? null,
    destination: form.destination ?? null
  };
}

export const acceptCustomerVisitRequestValidator = z
  .strictObject({
    requestId: z.string().min(1),
    expectedVersion: z.number().int().nonnegative(),
    requiredDate: z.iso.date(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    holdExpiresAt: z.iso.datetime({ offset: true }),
    timezone: requestTimezone,
    resourceIds: z.array(z.uuid()).min(1).max(20),
    crewId: z.string().min(1).nullable(),
    orderId: z.string().min(1).nullable(),
    quoteId: z.string().min(1).nullable(),
    title: z.string().trim().min(1).max(500),
    instructions: z.string().trim().max(2000).nullable(),
    destination: z.string().trim().max(2000).nullable(),
    idempotencyKey: z.string().trim().min(8).max(200)
  })
  .superRefine((input, ctx) => {
    if (new Set(input.resourceIds).size !== input.resourceIds.length) {
      ctx.addIssue({
        code: "custom",
        path: ["resourceIds"],
        message: "Resources must be unique"
      });
    }
    try {
      if (
        parseAbsolute(input.startsAt, "UTC").compare(
          parseAbsolute(input.endsAt, "UTC")
        ) >= 0
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["endsAt"],
          message: "End must follow start"
        });
      }
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["startsAt"],
        message: "Invalid interval"
      });
    }
  });

/** Reprogramming also checks the version of the reservation being replaced. */
export const rescheduleCustomerVisitRequestValidator =
  acceptCustomerVisitRequestValidator.safeExtend({
    expectedBookingVersion: z.number().int().nonnegative()
  });
export type VisitStatus = (typeof visitStatuses)[number];

/** The states in which a visit no longer changes. */
export const closedVisitStatuses: readonly VisitStatus[] = [
  "Completed",
  "Not Done",
  "Cancelled"
];

export const isVisitClosed = (status: string | null | undefined) =>
  closedVisitStatuses.includes(status as VisitStatus);

/** Measurement and installation visits need pieces when they are validated. */
export function visitNeedsPieces(
  status: VisitStatus,
  kind: VisitKind | null | undefined,
  pieceCount: number
): boolean {
  return (
    status === "To Validate" &&
    (kind === "Measurement" || kind === "Installation") &&
    pieceCount === 0
  );
}

/** A whole-day type always takes the day. */
export const slotFor = (wholeDay: boolean, slot: VisitSlot): VisitSlot =>
  wholeDay ? "Day" : slot;

/** Monday to Friday, as the database requires. */
export function isVisitDay(date: string): boolean {
  try {
    const day = getDayOfWeek(parseDate(date), "en-US");
    return day >= 1 && day <= 5;
  } catch {
    return false;
  }
}

/** The named refusal inside a database message, or null when it is a failure. */
export function visitRefusalCode(message: string): string | null {
  return (
    message.match(
      /VISIT_[A-Z_]+|serviceVisit_crew_(?:morning|afternoon)_key|serviceVisit_(?:weekday|reason|serviceJob)_check|serviceVisit_(?:crewId|visitTypeId|serviceJobId)_fkey|serviceVisit_rescheduledFromId_key|serviceVisit_serviceJobId_key|serviceVisitPiece_(?:label|size)_check/
    )?.[0] ?? null
  );
}

const visitDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Date is required" })
  .refine(isVisitDay, { message: "Visits run Monday to Friday" });

export const serviceVisitValidator = z.object({
  visitTypeId: z.string().min(1, { message: "Type is required" }),
  customerId: z.string().min(1, { message: "Customer is required" }),
  customerLocationId: z.string().min(1, { message: "Site is required" }),
  customerContactId: zfd.text(z.string().optional()),
  visitDate,
  slot: z.enum(visitSlots),
  crewId: zfd.text(z.string().optional()),
  salesOrderId: zfd.text(z.string().optional()),
  billable: zfd.checkbox(),
  notes: zfd.text(z.string().max(2000).optional()),
  destination: zfd.text(z.string().max(2000).optional())
});

export const visitRescheduleValidator = z.object({
  visitDate,
  slot: z.enum(visitSlots),
  crewId: zfd.text(z.string().optional()),
  reason: z.string().trim().min(1, { message: "Reason is required" }).max(2000)
});

export const saeOrderMappingValidator = z.object({
  folio: z.string().trim().min(1).max(100),
  verified: zfd.checkbox().refine((value) => value, {
    message: "Confirm the order and folio match"
  })
});

export const visitPieceValidator = z.object({
  id: zfd.text(z.string().optional()),
  expectedVersion: zfd.numeric(z.number().int().nonnegative().optional()),
  label: z.string().trim().min(1, { message: "Name is required" }).max(200),
  area: zfd.text(z.string().max(200).optional()),
  width: zfd.numeric(z.number().positive()),
  height: zfd.numeric(z.number().positive()),
  salesOrderLineId: zfd.text(z.string().optional())
});

export const crewValidator = z.object({
  id: zfd.text(z.string().optional()),
  name: z.string().trim().min(1, { message: "Name is required" }).max(100),
  groupId: zfd.text(z.string().optional()),
  supplierId: zfd.text(z.string().optional()),
  phone: zfd.text(z.string().max(30).optional()),
  active: zfd.checkbox()
});

export const completionPolicyValidator = z.object({
  checklist: z.array(z.string().trim().min(1).max(300)).max(30),
  before: z.number().int().min(0).max(20),
  after: z.number().int().min(0).max(20),
  general: z.number().int().min(0).max(20)
});

export const visitTypeValidator = z
  .object({
    id: zfd.text(z.string().optional()),
    name: z.string().trim().min(1, { message: "Name is required" }).max(100),
    kind: z.enum(visitKinds),
    durationMinutes: zfd.numeric(z.number().int().positive()),
    wholeDay: zfd.checkbox(),
    sortOrder: zfd.numeric(z.number().int().min(0).optional()),
    signatureRequirement: z.enum(["optional", "required"]).optional(),
    completionConfigured: zfd.text(z.literal("yes").optional()),
    completionChecklist: zfd.text(z.string().max(9300).optional()),
    completionBefore: zfd.numeric(z.number().int().min(0).max(20).optional()),
    completionAfter: zfd.numeric(z.number().int().min(0).max(20).optional()),
    completionGeneral: zfd.numeric(z.number().int().min(0).max(20).optional()),
    active: zfd.checkbox()
  })
  .superRefine((value, ctx) => {
    if (value.completionConfigured !== "yes") return;
    const policy = {
      checklist: (value.completionChecklist ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
      before: value.completionBefore,
      after: value.completionAfter,
      general: value.completionGeneral
    };
    if (!completionPolicyValidator.safeParse(policy).success) {
      ctx.addIssue({
        code: "custom",
        path: ["completionChecklist"],
        message: "Check the checklist and photo requirements"
      });
    }
  });

/** The types a company starts with: one per kind; an installation takes the day. */
export const defaultVisitTypes: readonly {
  name: string;
  kind: VisitKind;
  wholeDay: boolean;
  sortOrder: number;
}[] = visitKinds.map((kind, sortOrder) => ({
  name: kind,
  kind,
  wholeDay: kind === "Installation",
  sortOrder
}));

export type VisitAction =
  | "start"
  | "arrive"
  | "finish"
  | "notDone"
  | "cancel"
  | "reschedule"
  | "validate"
  | "return"
  | "schedule";

/** What a visit in this state can do; the database refuses the rest. */
export function visitActions(visit: {
  status: string;
  arrivedAt?: string | null;
}): VisitAction[] {
  switch (visit.status) {
    case "Pending":
      return ["schedule", "cancel"];
    case "Scheduled":
      return ["start", "notDone", "reschedule", "cancel"];
    case "In Progress":
      return visit.arrivedAt ? ["finish", "notDone"] : ["arrive", "notDone"];
    case "To Validate":
      return ["validate", "return"];
    case "Not Done":
      return ["reschedule"];
    default:
      return [];
  }
}

export { serviceVisitOrderLabel as orderLabel } from "@carbon/utils";

/** The customer and site shown together in the visit list. */
export function visitCustomerSite(row: {
  customerId: string;
  customer: { name: string | null } | null;
  location: { name: string | null } | null;
}): string {
  return [row.customer?.name ?? row.customerId, row.location?.name]
    .filter(Boolean)
    .join(" · ");
}

/** A finished order nobody installs yet, with no measurement open. */
export function waitsForInstallation(order: {
  customFields?: unknown;
  visits: { status: string; type: { kind: string } | null }[];
}): boolean {
  const tipo = (order.customFields as Record<string, unknown> | null)?.tipo;
  if (tipo === "base") return false;
  return !order.visits.some((visit) => {
    const gone = visit.status === "Cancelled" || visit.status === "Not Done";
    if (visit.type?.kind === "Installation") return !gone;
    if (visit.type?.kind === "Measurement") {
      return !gone && visit.status !== "Completed";
    }
    return false;
  });
}

/** Whole days an open visit is behind its date, or 0. */
export function daysBehind(
  visit: { visitDate: string; status: string },
  today: string
): number {
  if (!["Pending", "Scheduled", "In Progress"].includes(visit.status)) return 0;
  return Math.max(0, parseDate(today).compare(parseDate(visit.visitDate)));
}

/** The first working day from this one on. */
export function nextVisitDay(from: string): string {
  let day = parseDate(from);
  while (getDayOfWeek(day, "en-US") === 0 || getDayOfWeek(day, "en-US") === 6) {
    day = day.add({ days: 1 });
  }
  return day.toString();
}

/** The queues of the list, each with the states it shows. */
export const visitQueues = [
  {
    key: "open",
    statuses: ["Pending", "Scheduled", "In Progress", "To Validate"]
  },
  { key: "pending", statuses: ["Pending"] },
  { key: "scheduled", statuses: ["Scheduled"] },
  { key: "progress", statuses: ["In Progress"] },
  { key: "validate", statuses: ["To Validate"] },
  { key: "done", statuses: ["Completed"] },
  { key: "gone", statuses: ["Not Done", "Cancelled"] },
  { key: "all", statuses: visitStatuses }
] as const satisfies readonly {
  key: string;
  statuses: readonly VisitStatus[];
}[];
export type VisitQueueKey = (typeof visitQueues)[number]["key"];

export const visitQueue = (key: string | null) =>
  visitQueues.find((queue) => queue.key === key) ?? visitQueues[0];

/** What each refusal of the database means to the person. */
export const visitRefusal = {
  VISIT_TYPE_INACTIVE: msg({
    message: "The visit type is no longer available. Choose another type",
    context: "visit"
  }),
  VISIT_CREW_INACTIVE: msg({
    message: "The crew is no longer available. Choose another crew",
    context: "visit"
  }),
  VISIT_PIECE_CHANGED: msg({
    message: "The piece changed. Reload it before trying again",
    context: "visit"
  }),
  VISIT_CLOSED: msg({
    message: "A closed visit does not change",
    context: "visit"
  }),
  VISIT_TRANSITION: msg({
    message: "The visit is no longer in that state. Reload the page",
    context: "visit"
  }),
  VISIT_STARTS_PENDING: msg({
    message: "The visit is no longer in that state. Reload the page",
    context: "visit"
  }),
  VISIT_OTHER_CUSTOMER: msg({
    message: "The site, the contact or the order belongs to another customer",
    context: "visit"
  }),
  VISIT_ORDER_REQUIRED: msg({
    message: "An installation needs an order",
    context: "visit"
  }),
  VISIT_ORDER_NOT_READY: msg({
    message: "The order is not eligible for installation",
    context: "visit"
  }),
  VISIT_SAE_UNKNOWN: msg({
    message:
      "SAE information is incomplete or expired. Refresh the integration",
    context: "visit"
  }),
  VISIT_SAE_MAPPING: msg({
    message: "This order or folio is already linked to another record",
    context: "visit"
  }),
  VISIT_MEASUREMENT_OPEN: msg({
    message: "The order has an open measurement",
    context: "visit"
  }),
  VISIT_INSTALLATION_OPEN: msg({
    message: "The order already has an installation",
    context: "visit"
  }),
  VISIT_NOT_VALIDATED: msg({
    message: "The visit needs who validates it",
    context: "visit"
  }),
  VISIT_WITHOUT_PIECES: msg({
    message: "Add at least one piece before closing this visit",
    context: "visit"
  }),
  VISIT_SIGNATURE_REQUIRED: msg({
    message: "Add the customer signature before reporting this visit",
    context: "visit"
  }),
  VISIT_REQUIREMENTS_PENDING: msg({
    message: "Complete the checklist and required photos before reporting",
    context: "visit"
  }),
  VISIT_HISTORICAL_POLICY_PENDING: msg({
    message:
      "This imported visit needs its historical requirements reconciled before reporting",
    context: "visit"
  }),
  VISIT_OWN_CREW: msg({
    message: "Nobody validates the visit of their own crew",
    context: "visit"
  }),
  VISIT_REVIEWER_ROLE: msg({
    message: "An active administrator must review this visit",
    context: "visit"
  }),
  VISIT_NOT_AUTHORIZED: msg({
    message: "The visit still needs its authorization",
    context: "visit"
  }),
  VISIT_REPLACED_STARTED: msg({
    message: "The visit to replace already started",
    context: "visit"
  }),
  VISIT_NOT_BILLABLE: msg({
    message: "Only a billable visit opens a service job",
    context: "visit"
  }),
  VISIT_NOT_FOUND: msg({
    message: "The visit does not exist",
    context: "visit"
  }),
  VISIT_NO_REQUEST: msg({
    message: "There is nothing waiting for a decision",
    context: "visit"
  }),
  serviceVisit_crew_morning_key: msg({
    message: "The crew already has a visit that morning",
    context: "visit"
  }),
  serviceVisit_crew_afternoon_key: msg({
    message: "The crew already has a visit that afternoon",
    context: "visit"
  }),
  serviceVisit_weekday_check: msg({
    message: "Visits run Monday to Friday",
    context: "visit"
  }),
  serviceVisit_reason_check: msg({
    message: "Reason is required",
    context: "visit"
  }),
  serviceVisit_rescheduledFromId_key: msg({
    message: "This visit already has a change waiting",
    context: "visit"
  }),
  serviceVisitPiece_label_check: msg({
    message: "The piece needs a name",
    context: "visit"
  }),
  serviceVisitPiece_size_check: msg({
    message: "Width and height must be above zero",
    context: "visit"
  })
} as const;
export type VisitRefusalCode = keyof typeof visitRefusal;

/** The answer of a visit action: nothing to say, or why it was refused. */
export type VisitActionResult =
  | { ok: true }
  | { ok: false; code: VisitRefusalCode | null; message: string };

export function visitFailure(message: string): VisitActionResult {
  const code = visitRefusalCode(message);
  return {
    ok: false,
    code: code && code in visitRefusal ? (code as VisitRefusalCode) : null,
    message
  };
}
