// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Which customer a new conversation belongs to: the exact address or phone, never
// the domain. More than one match links nobody; a person picks.

import type { KyselyDatabase } from "@carbon/database/client";
import { type Kysely, sql } from "kysely";

/** The one customer of the matches, or null when there is none or more than one. */
export function onlyCustomer(
  matches: { customerId: string | null }[]
): string | null {
  const ids = new Set(matches.flatMap((m) => m.customerId ?? []));
  return ids.size === 1 ? ([...ids][0] as string) : null;
}

/** The last ten digits, so +52, 521 and spaces compare equal. */
export function phoneDigits(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

const last10 = (column: string) =>
  sql`right(regexp_replace(coalesce(${sql.ref(column)}, ''), '\\D', '', 'g'), 10)`;

/** Registered contacts first; with none, the customer of the sender's earlier conversations. */
export async function customerOfSender(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  sender: { email?: string | null; phone?: string | null }
): Promise<string | null> {
  const email = sender.email?.trim().toLowerCase() || null;
  const phone = email ? null : phoneDigits(sender.phone);
  if (!email && !phone) return null;

  const contacts = await sql<{ customerId: string }>`
    select distinct cc."customerId"
    from "contact" k
    join "customerContact" cc on cc."contactId" = k."id" and cc."companyId" = k."companyId"
    where k."companyId" = ${companyId} and ${
      email
        ? sql`lower(k."email") = ${email}`
        : sql`${phone} in (${last10("k.mobilePhone")}, ${last10("k.workPhone")}, ${last10("k.homePhone")})`
    }
    limit 2
  `.execute(db);
  if (contacts.rows.length > 0) return onlyCustomer(contacts.rows);

  const earlier = await sql<{ customerId: string }>`
    select distinct "customerId" from "inboxConversation"
    where "companyId" = ${companyId} and "customerId" is not null and ${
      email
        ? sql`lower("contactEmail") = ${email}`
        : sql`${last10("contactPhone")} = ${phone}`
    }
    limit 2
  `.execute(db);
  return onlyCustomer(earlier.rows);
}
