// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { cn } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { NavLink } from "react-router";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";

/** The sections of the inbox settings the caller can open. The signature is everyone's. */
export default function SettingsTabs() {
  const { t } = useLingui();
  const sees = usePermissions().has({ "inbox.settings": "View" });
  const tabs = [
    { to: path.to.inboxSettingsGeneral, label: t`General`, show: sees },
    { to: path.to.inboxSettingsHolidays, label: t`Holidays`, show: sees },
    { to: path.to.inboxSettingsAccounts, label: t`Accounts`, show: sees },
    { to: path.to.inboxSettingsCaseTypes, label: t`Case types`, show: sees },
    { to: path.to.inboxSettingsAgent, label: t`AI agent`, show: sees },
    {
      to: path.to.inboxAssignmentRules,
      label: t`Assignment rules`,
      show: sees
    },
    {
      to: path.to.inboxSignature,
      label: t`My signature`,
      show: true
    }
  ].filter((tab) => tab.show);
  return (
    <nav aria-label={t`Inbox settings`} className="flex flex-wrap gap-1">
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
