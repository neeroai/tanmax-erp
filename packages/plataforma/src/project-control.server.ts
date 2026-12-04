// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readLoose, readNull, writeUnavailable } from "./_inert";

export const closeEarnedValuePeriod = writeUnavailable;
export const resumeWork = writeUnavailable;
export const stopWork = writeUnavailable;
export const updateProjectControlSettings = writeUnavailable;
export const updateElementEarnedValue = writeUnavailable;
export const buildAcwpExport = readNull;
export const getEarnedValue = readNull;
export const getEarnedValueSnapshots = readLoose;

type BudgetClient = { from: (table: any) => any };

export type BudgetCheck = {
  status: "ok" | "warn" | "block";
  notices: {
    projectId: string;
    ownerId: string;
    title: string;
    body: string;
  }[];
  [key: string]: any;
};

const BLOCK_MESSAGE =
  "No disponible en Tanmax v1: el control de presupuesto (Block) de este proyecto no puede evaluarse";

/** A project set to Block cannot be checked here, so a charge to it is blocked; None and Warn pass. */
export async function checkBudgetAvailability(
  _db: unknown,
  client: BudgetClient,
  input: {
    companyId: string;
    charges?: { projectId: string }[];
    projectId?: string | null;
    [key: string]: any;
  }
): Promise<BudgetCheck> {
  const ids = [
    ...new Set([
      ...(input.charges ?? []).map((charge) => charge.projectId),
      ...(input.projectId ? [input.projectId] : [])
    ])
  ];
  if (ids.length === 0) return { status: "ok", notices: [] };
  const projects = await client
    .from("project")
    .select("id, budgetControl")
    .eq("companyId", input.companyId)
    .in("id", ids);
  if (projects.error) return { status: "block", notices: [] };
  const blocked = ((projects.data ?? []) as { budgetControl: string }[]).some(
    (project) => project.budgetControl === "Block"
  );
  return { status: blocked ? "block" : "ok", notices: [] };
}

/** A timesheet is never refused for budget; nothing is evaluated here. */
export function checkTimesheetBudget(
  ..._args: any[]
): Promise<BudgetCheck & { message: string }> {
  return Promise.resolve({ status: "ok", notices: [], message: "" });
}

export function formatBudgetCheckMessage(
  _db: unknown,
  _companyId: string,
  result: { status?: string }
): Promise<string> {
  return Promise.resolve(result.status === "block" ? BLOCK_MESSAGE : "");
}
