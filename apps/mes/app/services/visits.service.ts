// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { fetchAllRecords } from "@carbon/database";
import { storage } from "@carbon/files";
import { datetime } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";

type Client = SupabaseClient<Database>;
export type VisitStatus = Database["public"]["Enums"]["serviceVisitStatus"];
export type VisitStep = "start" | "arrive" | "finish" | "notDone";

export const visitSteps = [
  "start",
  "arrive",
  "finish",
  "notDone"
] as const satisfies readonly VisitStep[];

const OPEN: readonly VisitStatus[] = ["Scheduled", "In Progress"];

const COLUMNS =
  "*, type:serviceVisitType!serviceVisit_visitTypeId_fkey(name, kind), customer:customer!serviceVisit_customerId_fkey(name), location:customerLocation!serviceVisit_customerLocationId_fkey(name, address(addressLine1, addressLine2, city, stateProvince, postalCode)), contact:customerContact!serviceVisit_customerContactId_fkey(contact(fullName, mobilePhone)), salesOrder:salesOrder!serviceVisit_salesOrderId_fkey(salesOrderId, customFields)";

/** The historical signature name, still excluded from the evidence list. */
export const SIGNATURE = "signature.png";

export const visitFolder = (companyId: string, visitId: string) =>
  `${companyId}/service-visit/${visitId}`;

/** Each attempt has its own object; it cannot overwrite a previous signature. */
export const visitSignaturePath = (
  companyId: string,
  visitId: string,
  token: string
) => `${visitFolder(companyId, visitId)}/signatures/${token}.png`;

/** What a person in the field can do with a visit in this state. */
export function fieldSteps(visit: {
  status: VisitStatus;
  arrivedAt: string | null;
}): VisitStep[] {
  if (visit.status === "Scheduled") return ["start", "notDone"];
  if (visit.status !== "In Progress") return [];
  return visit.arrivedAt ? ["finish", "notDone"] : ["arrive", "notDone"];
}

/** The crews a person belongs to. */
export async function getCrewIdsOf(client: Client, companyId: string) {
  const crews = await fetchAllRecords(() =>
    client
      .rpc("service_visit_my_crew_ids", { p_company_id: companyId })
      .order("crewId", { ascending: true })
  );
  if (crews.error) return { data: null, error: crews.error };
  return { data: crews.data.map((crew) => crew.crewId), error: null };
}

/** All open visits of some crews, oldest first. */
export async function getRoute(
  client: Client,
  companyId: string,
  crewIds: string[]
) {
  return fetchAllRecords(() =>
    client
      .from("serviceVisit")
      .select(COLUMNS)
      .eq("companyId", companyId)
      .in("crewId", crewIds)
      .in("status", [...OPEN])
      .order("visitDate", { ascending: true })
      .order("slot", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** A visit of one of the crews; nobody else's visit is found. */
export async function getRouteVisit(
  client: Client,
  companyId: string,
  crewIds: string[],
  visitId: string
) {
  return client
    .from("serviceVisit")
    .select(COLUMNS)
    .eq("companyId", companyId)
    .eq("id", visitId)
    .in("crewId", crewIds)
    .maybeSingle();
}

export async function getVisitPieces(
  client: Client,
  companyId: string,
  visitId: string
) {
  return fetchAllRecords(() =>
    client
      .from("serviceVisitPiece")
      .select("id, label, area, width, height, salesOrderLineId, version")
      .eq("companyId", companyId)
      .eq("serviceVisitId", visitId)
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** The lines of the visit's order, read with the caller's permissions. */
export async function getVisitOrderLines(
  client: Client,
  companyId: string,
  salesOrderId: string
) {
  return fetchAllRecords(() =>
    client
      .from("salesOrderLine")
      .select("id, description, saleQuantity")
      .eq("companyId", companyId)
      .eq("salesOrderId", salesOrderId)
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
}

export async function getVisitFiles(
  client: Client,
  companyId: string,
  visitId: string,
  category?: "before" | "after" | "general"
) {
  return storage(client)
    .company(companyId)
    .list(
      category
        ? `${visitFolder(companyId, visitId)}/evidence/${category}`
        : visitFolder(companyId, visitId)
    );
}

export async function getVisitChecklist(
  client: Client,
  companyId: string,
  visitId: string
) {
  return client
    .from("serviceVisitChecklistMark")
    .select("position, checked")
    .eq("companyId", companyId)
    .eq("serviceVisitId", visitId);
}

export async function markVisitChecklist(
  client: Client,
  args: {
    companyId: string;
    visitId: string;
    userId: string;
    position: number;
    checked: boolean;
  }
) {
  return client.rpc("service_visit_field_action", {
    p_company_id: args.companyId,
    p_visit_id: args.visitId,
    p_actor: args.userId,
    p_action: "checklist",
    p_data: { position: args.position, checked: args.checked }
  });
}

/** The columns a step writes; the database refuses a step out of order. */
export function stepColumns(step: VisitStep, reason: string | null) {
  const at = datetime.timestamp();
  switch (step) {
    case "start":
      return { status: "In Progress" as const, startedAt: at };
    case "arrive":
      return { arrivedAt: at };
    case "finish":
      return { status: "To Validate" as const, finishedAt: at };
    case "notDone":
      return { status: "Not Done" as const, reason };
  }
}

/** Moves a visit from the state the person saw. No row: it moved meanwhile. */
export async function reportVisit(
  client: Client,
  args: {
    companyId: string;
    visitId: string;
    userId: string;
    from: VisitStatus;
    step: VisitStep;
    reason: string | null;
  }
) {
  const result = await client.rpc("service_visit_field_action", {
    p_company_id: args.companyId,
    p_visit_id: args.visitId,
    p_actor: args.userId,
    p_action: "report",
    p_data: { from: args.from, step: args.step, reason: args.reason }
  });
  return {
    ...result,
    data: result.data === true ? { id: args.visitId } : null
  };
}

export async function addVisitPiece(
  client: Client,
  args: {
    companyId: string;
    visitId: string;
    userId: string;
    label: string;
    area: string | null;
    salesOrderLineId: string | null;
    width: number;
    height: number;
  }
) {
  return client.rpc("service_visit_field_action", {
    p_company_id: args.companyId,
    p_visit_id: args.visitId,
    p_actor: args.userId,
    p_action: "piece",
    p_data: {
      label: args.label,
      area: args.area,
      salesOrderLineId: args.salesOrderLineId,
      width: args.width,
      height: args.height
    }
  });
}

export async function removeVisitPiece(
  client: Client,
  args: {
    companyId: string;
    visitId: string;
    userId: string;
    pieceId: string;
    expectedVersion: number;
  }
) {
  return client.rpc("service_visit_field_action", {
    p_company_id: args.companyId,
    p_visit_id: args.visitId,
    p_actor: args.userId,
    p_action: "removePiece",
    p_data: { pieceId: args.pieceId, expectedVersion: args.expectedVersion }
  });
}

/** Records who signed; the drawing is already in the visit's folder. */
export async function signVisit(
  client: Client,
  args: {
    companyId: string;
    visitId: string;
    userId: string;
    signedByName: string;
    signatureToken: string;
  }
) {
  return client.rpc("service_visit_field_action", {
    p_company_id: args.companyId,
    p_visit_id: args.visitId,
    p_actor: args.userId,
    p_action: "sign",
    p_data: {
      signedByName: args.signedByName,
      signatureToken: args.signatureToken
    }
  });
}
