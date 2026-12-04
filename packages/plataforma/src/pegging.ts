// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

export type WriteGroupPegs = any;
export type GroupPegInput = {
  planningGroupId: string;
  itemId: string;
  locationId: string;
  demands: PegDemand[];
  supplies: PegSupply[];
  [key: string]: any;
};
export type PegDemand = { [key: string]: any };
export type PegDemandSourceType = any;
export type PegSupply = { [key: string]: any };
export type PegPriorityRule = string;
export type MemberMove = { [key: string]: any };
export type MemberPosition = { [key: string]: any };

import { addDays } from "@carbon/database/revenue-schedule";
import { round } from "@carbon/utils";

export function memberPositionsOf(
  input: GroupPegInput,
  memberProjectIds: readonly string[],
  priorities: Readonly<Record<string, number>>
): MemberPosition[] {
  return memberProjectIds.map((projectId) => ({
    projectId,
    priority: priorities[projectId] ?? 100,
    demands: input.demands.filter((d) => d.projectId === projectId),
    supplies: input.supplies.filter((s) => s.ownerProjectId === projectId)
  }));
}

export function proposeMemberMoves(args: {
  members: MemberPosition[];
  horizonEndDate: string;
  leadTimeDays: number;
  today: string;
  priorityRule?: PegPriorityRule;
}): MemberMove[] {
  const positions = args.members.map((member) => {
    const demands = member.demands
      .filter(
        (d: PegDemand) => d.needDate <= args.horizonEndDate && d.quantity > 0
      )
      .sort((a: PegDemand, b: PegDemand) =>
        a.needDate.localeCompare(b.needDate)
      );
    const stock = member.supplies
      .filter(
        (s: PegSupply) =>
          s.supplyType === "Stock" && s.availableDate <= args.today
      )
      .reduce((n: number, s: PegSupply) => n + s.quantity, 0);
    const other = member.supplies
      .filter(
        (s: PegSupply) =>
          s.supplyType !== "Stock" && s.availableDate <= args.horizonEndDate
      )
      .reduce((n: number, s: PegSupply) => n + s.quantity, 0);
    const demand = demands.reduce(
      (n: number, d: PegDemand) => n + d.quantity,
      0
    );
    return {
      ...member,
      projectId: member.projectId,
      priority: member.priority,
      demands,
      available: stock,
      excess: Math.max(0, stock + other - demand),
      short: Math.max(0, demand - stock - other)
    };
  });
  positions.sort((a, b) =>
    args.priorityRule === "Project Priority"
      ? a.priority - b.priority ||
        (a.demands[0]?.needDate ?? "").localeCompare(
          b.demands[0]?.needDate ?? ""
        )
      : (a.demands[0]?.needDate ?? "").localeCompare(
          b.demands[0]?.needDate ?? ""
        ) || a.priority - b.priority
  );
  // A lead time that is not a whole positive number of days pays back on the need date.
  const leadDays =
    Number.isInteger(args.leadTimeDays) && args.leadTimeDays > 0
      ? args.leadTimeDays
      : 0;
  const moves: MemberMove[] = [];
  for (const receiver of positions) {
    let remaining = receiver.short;
    const needDate = receiver.demands[0]?.needDate;
    if (!remaining || !needDate) continue;
    for (const type of ["Transfer", "Borrow"] as const)
      for (const lender of positions) {
        if (
          remaining <= 0 ||
          lender.projectId === receiver.projectId ||
          lender.short > 0
        )
          continue;
        const nextNeed = lender.demands.find(
          (d: PegDemand) => d.needDate > needDate
        )?.needDate;
        if (type === "Borrow" && !nextNeed) continue;
        const quantity = Math.min(
          remaining,
          type === "Transfer"
            ? Math.min(lender.available, lender.excess)
            : lender.available
        );
        if (quantity <= 0) continue;
        moves.push({
          type,
          fromProjectId: lender.projectId,
          toProjectId: receiver.projectId,
          quantity,
          needDate,
          paybackDueDate:
            type === "Borrow" ? addDays(nextNeed, -leadDays) : null
        });
        lender.available = round(lender.available - quantity);
        lender.excess = Math.max(0, round(lender.excess - quantity));
        remaining = round(remaining - quantity);
      }
  }
  return moves;
}

export function applyMemberMoves(
  input: GroupPegInput,
  moves: readonly MemberMove[],
  today: string
): GroupPegInput {
  const supplies = input.supplies.map((supply) => ({ ...supply }));
  for (const move of moves) {
    let remaining = move.quantity;
    for (const supply of supplies) {
      if (remaining <= 0) break;
      if (
        supply.supplyType !== "Stock" ||
        supply.ownerProjectId !== move.fromProjectId ||
        supply.availableDate > today
      )
        continue;
      const quantity = Math.min(remaining, supply.quantity);
      supply.quantity = round(supply.quantity - quantity);
      remaining = round(remaining - quantity);
      supplies.push({
        ...supply,
        supplyId: move.toProjectId,
        ownerProjectId: move.toProjectId,
        quantity
      });
    }
  }
  return {
    ...input,
    supplies: supplies.filter((supply) => supply.quantity > 0)
  };
}
