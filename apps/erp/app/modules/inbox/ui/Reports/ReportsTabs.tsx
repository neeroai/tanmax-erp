// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { cn } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { NavLink } from "react-router";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";

/** The reports of the inbox: history for everyone who reads it, the others for the authorizer and the settings. */
export default function ReportsTabs() {
  const { t } = useLingui();
  const permissions = usePermissions();
  const sees =
    permissions.has({ "inbox.direction": "View" }) ||
    permissions.has({ "inbox.settings": "View" });
  const tabs = [
    { to: path.to.inboxHistory, label: t`History`, show: true },
    { to: path.to.inboxResponseTimes, label: t`Response times`, show: sees },
    { to: path.to.inboxAiAccuracy, label: t`AI accuracy`, show: sees },
    { to: path.to.inboxAssignmentRules, label: t`Assignment rules`, show: sees }
  ].filter((tab) => tab.show);
  return (
    <nav aria-label={t`Inbox reports`} className="flex flex-wrap gap-1">
      <NavLink
        to={path.to.inbox}
        end
        className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/50"
      >
        {t`Back to the inbox`}
      </NavLink>
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) =>
            cn(
              "rounded-lg px-3 py-1.5 text-sm",
              isActive
                ? "bg-accent font-medium"
                : "text-muted-foreground hover:bg-accent/50"
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
