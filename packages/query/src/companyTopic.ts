// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/** Visit signals omit row identifiers because the company topic includes technicians. */
export const companyTopic = (companyId: string, table: string) => {
  const topic = ["serviceVisit", "serviceVisitPiece", "serviceVisitEvent"].includes(table)
    ? `${table}Signal`
    : table;
  return `company:${companyId}:${topic}`;
};
