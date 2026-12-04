// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { path } from "~/utils/path";
import type { AccuracyRow } from "../../inbox.utils";

/** How often a person kept the case type the AI chose, per type. */
export default function AiAccuracy({
  report
}: {
  report: {
    days: 7 | 30;
    truncated: boolean;
    caseTypes: { id: string; name: string }[];
    rows: AccuracyRow[];
    total: number | null;
  };
}) {
  const { t } = useLingui();
  const names = new Map(report.caseTypes.map((c) => [c.id, c.name]));
  const periods = [
    { id: 7, label: t`7 days` },
    { id: 30, label: t`30 days` }
  ];
  const columns = [
    t`AI case type`,
    t`Cases`,
    t`Confirmed`,
    t`Changed by a person`,
    t`Typed by a person`,
    t`Not reviewed`,
    t`Discarded`,
    t`Kept`
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t`Cases the AI opened in the period, by the type it chose. Kept is the share of the reviewed cases where a person left that type as it was. The inbox does not record who reassigned a case or corrections written in notes, so those figures are not shown.`}
      </p>
      <nav aria-label={t`Period`} className="flex gap-2">
        {periods.map((p) => (
          <Link
            key={p.id}
            to={`${path.to.inboxAiAccuracy}?days=${p.id}`}
            aria-current={report.days === p.id ? "page" : undefined}
            className="rounded-full border px-3 py-1 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium"
          >
            {p.label}
          </Link>
        ))}
      </nav>
      {report.truncated && (
        <p role="status" className="text-sm text-muted-foreground">
          {t`Only the most recent 5000 cases of the period were read.`}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-muted-foreground">
              {columns.map((c) => (
                <th key={c} scope="col" className="min-w-28 p-3">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr
                key={row.caseTypeId ?? "none"}
                className="border-b last:border-0"
              >
                <th scope="row" className="p-3 font-medium">
                  {row.caseTypeId
                    ? (names.get(row.caseTypeId) ?? t`Deleted type`)
                    : t`No type`}
                </th>
                <td className="p-3 tabular-nums">{row.cases}</td>
                <td className="p-3 tabular-nums">{row.confirmed}</td>
                <td className="p-3 tabular-nums">{row.corrected}</td>
                <td className="p-3 tabular-nums">{row.typedByPerson}</td>
                <td className="p-3 tabular-nums">{row.pending}</td>
                <td className="p-3 tabular-nums">{row.discarded}</td>
                <td className="p-3 tabular-nums">
                  {row.rate === null
                    ? "—"
                    : `${Math.trunc(row.rate * 100 + 0.5)}%`}
                </td>
              </tr>
            ))}
            {!report.total && (
              <tr>
                <td
                  colSpan={columns.length}
                  className="p-3 text-muted-foreground"
                >
                  {t`No cases in this period.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
