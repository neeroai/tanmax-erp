// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { path } from "~/utils/path";
import type { InboxChannel, TimingMetrics } from "../../inbox.utils";
import { usePersonName } from "../Conversation/usePersonName";
import { useChannelLabel } from "../List/ChannelGlyph";

type Report = {
  period: "today" | "7" | "30";
  truncated: boolean;
  businessHours: { start: string; end: string; days: number[] };
  overall: TimingMetrics;
  survey: { good: number; fair: number; poor: number };
  byChannel: { channel: InboxChannel; metrics: TimingMetrics }[];
  byPerson: { assignee: string | null; metrics: TimingMetrics }[];
};

const MINUTE = 60_000;

/** A duration as days, hours and minutes; "—" when there is none to show. */
function useDuration() {
  const { t } = useLingui();
  return (ms: number | null) => {
    if (ms === null) return "—";
    const minutes = Math.trunc(ms / MINUTE + 0.5);
    const days = Math.trunc(minutes / 1440);
    const hours = Math.trunc((minutes % 1440) / 60);
    const rest = minutes % 60;
    if (days > 0) return hours > 0 ? t`${days} d ${hours} h` : t`${days} d`;
    if (hours > 0) return rest > 0 ? t`${hours} h ${rest} min` : t`${hours} h`;
    return t`${rest} min`;
  };
}

function MetricsTable({
  title,
  firstColumn,
  rows
}: {
  title: string;
  firstColumn: string;
  rows: { key: string; name: string; metrics: TimingMetrics }[];
}) {
  const { t } = useLingui();
  const duration = useDuration();
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">{title}</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="min-w-40 p-3">
                {firstColumn}
              </th>
              <th scope="col" className="p-3">{t`Conversations`}</th>
              <th scope="col" className="p-3">{t`First response`}</th>
              <th scope="col" className="p-3">{t`Time to close`}</th>
              <th scope="col" className="p-3">{t`Outside the window`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, name, metrics }) => (
              <tr key={key} className="border-b last:border-0">
                <th scope="row" className="p-3 font-medium">
                  {name}
                </th>
                <td className="p-3 tabular-nums">{metrics.conversations}</td>
                <td className="p-3">{duration(metrics.firstResponseMs)}</td>
                <td className="p-3">{duration(metrics.closeMs)}</td>
                <td className="p-3 tabular-nums">
                  {metrics.outsideWindow ?? "—"}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="p-3 text-muted-foreground">
                  {t`No conversations in this period.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** First-response and close times, by owner and by channel, for a period. */
export default function ResponseTimes({ report }: { report: Report }) {
  const { t } = useLingui();
  const personName = usePersonName();
  const { survey } = report;
  const periods = [
    { id: "today", label: t`Today` },
    { id: "7", label: t`7 days` },
    { id: "30", label: t`30 days` }
  ] as const;
  const channelLabel = useChannelLabel();
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t`Conversations created in the period, by their current owner. The first response is the first reply a person sent, counted in business hours (${report.businessHours.start} to ${report.businessHours.end}). Outside the window: chats left unanswered for more than 24 hours.`}
      </p>
      <nav aria-label={t`Period`} className="flex gap-2">
        {periods.map((p) => (
          <Link
            key={p.id}
            to={`${path.to.inboxResponseTimes}?period=${p.id}`}
            aria-current={report.period === p.id ? "page" : undefined}
            className="rounded-full border px-3 py-1 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium"
          >
            {p.label}
          </Link>
        ))}
      </nav>
      {report.truncated && (
        <p role="status" className="text-sm text-muted-foreground">
          {t`Only the most recent 5000 conversations of the period were read.`}
        </p>
      )}
      {survey.good + survey.fair + survey.poor > 0 && (
        <p className="text-sm">
          {t`Survey: ${survey.good} good, ${survey.fair} fair, ${survey.poor} poor`}
        </p>
      )}
      <MetricsTable
        title={t`By owner`}
        firstColumn={t({ message: "Owner", context: "inbox" })}
        rows={report.byPerson.map((row) => ({
          key: row.assignee ?? "none",
          name: row.assignee
            ? personName(row.assignee)
            : t({ message: "No owner", context: "inbox" }),
          metrics: row.metrics
        }))}
      />
      <MetricsTable
        title={t`By channel`}
        firstColumn={t`Channel`}
        rows={report.byChannel.map((row) => ({
          key: row.channel,
          name: channelLabel(row.channel),
          metrics: row.metrics
        }))}
      />
    </div>
  );
}
