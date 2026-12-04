// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { redirect } from "@carbon/utils";
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { zfd } from "zod-form-data";
import {
  type VisitActionResult,
  visitFailure,
  officeVisitRescheduleFormValidator,
  requestSlotInstants,
  requestWallTimeInstant,
  visitPieceValidator,
  visitRescheduleValidator
} from "~/modules/service/service.visits";
import { path } from "~/utils/path";

const text = zfd.text(z.string().max(2000).optional());

const visitAction = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("decide"),
    decision: z.enum(["Approved", "Rejected"]),
    notes: text
  }),
  z.object({
    intent: z.literal("cancel"),
    reason: text,
    idempotencyKey: zfd.text(z.string().min(8).max(200).optional())
  }),
  z.object({
    intent: z.literal("report"),
    step: z.enum(["start", "arrive", "finish", "notDone"]),
    reason: text
  }),
  z.object({
    intent: z.literal("validate"),
    outcome: z.enum(["Completed", "Returned"]),
    rating: zfd.numeric(z.number().int().min(1).max(5).optional()),
    comment: text
  }),
  z.object({ intent: z.literal("confirm") }),
  z.object({
    intent: z.literal("checklist"),
    position: zfd.numeric(z.number().int().min(0).max(29)),
    checked: z.enum(["true", "false"])
  }),
  z.object({ intent: z.literal("crew"), crewId: text }),
  z.object({
    intent: z.literal("notes"),
    notes: text,
    expectedNotes: z.string().max(2000),
    expectedNotesIsNull: z.enum(["true", "false"])
  }),
  z.object({ intent: z.literal("openJob"), locationId: z.string().min(1) }),
  visitPieceValidator.extend({ intent: z.literal("piece") }),
  z.object({
    intent: z.literal("deletePiece"),
    id: z.string().min(1),
    expectedVersion: zfd.numeric(z.number().int().nonnegative())
  }),
  visitRescheduleValidator.extend({ intent: z.literal("reschedule") })
]);

/** Every action of the visit's record; the service checks who may do it. */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  const serviceVisitId = params.visitId;
  if (!serviceVisitId) throw new Response("Not found", { status: 404 });

  const formData = await request.formData();
  if (formData.get("intent") === "office-reschedule") {
    const parsed = await validator(officeVisitRescheduleFormValidator).validate(
      formData
    );
    if (parsed.error) return visitFailure("Invalid reschedule details");
    const options = await api.service.getCustomerVisitRequestOptions({
      limit: 1
    });
    if (options.error || !options.data.configuration)
      return visitFailure("Schedule configuration is required");
    const configuration = options.data.configuration;
    const instants = requestSlotInstants(
      parsed.data.requiredDate,
      parsed.data.slot,
      configuration
    );
    const holdExpiresAt = requestWallTimeInstant(
      parsed.data.holdExpiresAt,
      configuration.timezone
    );
    if (!instants || !holdExpiresAt)
      return visitFailure("Invalid date or reservation expiration");
    const moved = await api.service.rescheduleLegacyOfficeVisit({
      serviceVisitId,
      bookingId: parsed.data.bookingId,
      expectedBookingVersion: parsed.data.expectedBookingVersion,
      idempotencyKey: parsed.data.idempotencyKey,
      requiredDate: parsed.data.requiredDate,
      ...instants,
      holdExpiresAt,
      timezone: configuration.timezone,
      resourceIds: [
        parsed.data.primaryResourceId,
        ...parsed.data.resourceIds.filter(
          (id) => id !== parsed.data.primaryResourceId
        )
      ],
      crewId: parsed.data.crewId ?? null,
      reason: parsed.data.reason
    });
    if (moved.error) return visitFailure(moved.error.message);
    throw redirect(path.to.serviceVisit(moved.data.visitId));
  }
  const parsed = visitAction.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return visitFailure(parsed.error.issues[0]?.message ?? "");
  }
  const form = parsed.data;
  const service = api.service;

  const run = async () => {
    switch (form.intent) {
      case "decide":
        return service.decideServiceVisit({
          serviceVisitId,
          decision: form.decision,
          notes: form.notes
        });
      case "cancel":
        return service.cancelServiceVisit({
          serviceVisitId,
          reason: form.reason ?? "",
          idempotencyKey: form.idempotencyKey
        });
      case "report":
        return service.reportServiceVisit({
          serviceVisitId,
          step: form.step,
          reason: form.reason
        });
      case "validate":
        return service.validateServiceVisit({
          serviceVisitId,
          outcome: form.outcome,
          rating: form.rating,
          comment: form.comment
        });
      case "confirm":
        return service.updateServiceVisit({
          serviceVisitId,
          customerConfirmed: true
        });
      case "checklist":
        return service.markServiceVisitChecklist({
          serviceVisitId,
          position: form.position,
          checked: form.checked === "true"
        });
      case "crew":
        return service.updateServiceVisit({
          serviceVisitId,
          crewId: form.crewId ?? null
        });
      case "notes":
        return service.updateServiceVisit({
          serviceVisitId,
          notes: form.notes ?? null,
          expectedNotes:
            form.expectedNotesIsNull === "true" ? null : form.expectedNotes
        });
      case "openJob":
        return service.openServiceVisitJob({
          serviceVisitId,
          locationId: form.locationId
        });
      case "piece": {
        const { intent: _intent, ...piece } = form;
        return service.upsertServiceVisitPiece({ serviceVisitId, ...piece });
      }
      case "deletePiece":
        return service.deleteServiceVisitPiece({
          serviceVisitId,
          id: form.id,
          expectedVersion: form.expectedVersion
        });
      case "reschedule": {
        const { intent: _intent, ...change } = form;
        const moved = await service.rescheduleServiceVisit({
          serviceVisitId,
          ...change
        });
        if (!moved.error) throw redirect(path.to.serviceVisit(moved.data.id));
        return moved;
      }
    }
  };

  const result = await run();
  if (result.error) return visitFailure(result.error.message);
  return { ok: true } satisfies VisitActionResult;
}
