// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, ChoiceSelect, HStack, IconButton } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";
import { Link, useSearchParams } from "react-router";
import { New } from "~/components";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { visitKinds } from "../../service.visits";
import { useVisitKindLabels } from "./VisitStatus";

export type AgendaView = "day" | "week" | "month" | "routes" | "technicians";

/** Switches what the agenda shows. Also over Carbon's grid of technicians. */
export function AgendaViews({ view }: { view: AgendaView }) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const [searchParams] = useSearchParams();
  const views: { key: AgendaView; label: string }[] = [
    { key: "day", label: t({ message: "Day", context: "visit" }) },
    { key: "week", label: t({ message: "Week", context: "visit" }) },
    { key: "month", label: t({ message: "Month", context: "visit" }) },
    { key: "routes", label: t({ message: "Team routes", context: "visit" }) },
    {
      key: "technicians",
      label: t({ message: "Technicians", context: "visit" })
    }
  ];
  const to = (key: AgendaView) => {
    const params = new URLSearchParams(searchParams);
    params.set("view", key);
    return `?${params}`;
  };
  return (
    <HStack spacing={1} className="flex-wrap">
      {views
        .filter((entry) =>
          entry.key === "technicians"
            ? permissions.has({ "service.schedule": "View" })
            : permissions.has({ "service.visits": "View" })
        )
        .map((entry) => (
          <Button
            key={entry.key}
            asChild
            variant={entry.key === view ? "active" : "ghost"}
            className="max-md:min-h-11"
          >
            <Link
              to={to(entry.key)}
              aria-current={entry.key === view ? "page" : undefined}
            >
              {entry.label}
            </Link>
          </Button>
        ))}
    </HStack>
  );
}

/** The crews' agenda: its views, its dates and a new visit. */
export function AgendaHeader({
  view,
  label,
  previous,
  next
}: {
  view: AgendaView;
  label: string;
  previous: string;
  next: string;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const kindLabels = useVisitKindLabels();
  const kind = visitKinds.find((value) => value === searchParams.get("kind"));
  const go = (date: string | null) => {
    const params = new URLSearchParams(searchParams);
    if (date) params.set("date", date);
    else params.delete("date");
    setSearchParams(params);
  };
  return (
    <HStack className="flex flex-wrap justify-between gap-y-2 border-b border-border bg-card px-4 py-2">
      <AgendaViews view={view} />
      <HStack className="flex-wrap gap-y-2">
        <ChoiceSelect
          aria-label={t({ message: "Type", context: "visit" })}
          value={kind ?? "all"}
          options={[
            { value: "all", title: t({ message: "All", context: "visit" }) },
            ...visitKinds.map((value) => ({ value, title: kindLabels[value] }))
          ]}
          onChange={(value) => {
            const params = new URLSearchParams(searchParams);
            if (value === "all") params.delete("kind");
            else params.set("kind", value);
            setSearchParams(params);
          }}
        />
        <Button variant="secondary" onClick={() => go(null)}>
          {t({ message: "Today", context: "visit" })}
        </Button>
        <IconButton
          variant="secondary"
          icon={<LuChevronLeft />}
          aria-label={t({ message: "Previous", context: "visit" })}
          onClick={() => go(previous)}
        />
        <span className="min-w-[130px] text-center text-sm font-medium">
          {label}
        </span>
        <IconButton
          variant="secondary"
          icon={<LuChevronRight />}
          aria-label={t({ message: "Next", context: "visit" })}
          onClick={() => go(next)}
        />
        {permissions.has({ "service.visits": "Create" }) ? (
          <New
            label={t({ message: "Visit", context: "visit" })}
            to={
              kind
                ? `${path.to.serviceVisitNew}?${new URLSearchParams({ kind })}`
                : path.to.serviceVisitNew
            }
          />
        ) : null}
      </HStack>
    </HStack>
  );
}
