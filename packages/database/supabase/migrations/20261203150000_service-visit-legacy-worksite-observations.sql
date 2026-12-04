-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- The mapping alone does not establish whether the legacy worksite is
-- resolved, unresolved or archived. An observation is not a cutover proof:
-- obras is shared and can still change independently of Citas.
ALTER TABLE "serviceVisitLegacyLocation"
  ADD COLUMN IF NOT EXISTS "sourceSnapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "sourceObservedAt" TIMESTAMPTZ;

ALTER TABLE "serviceVisitLegacyLocation" DROP CONSTRAINT IF EXISTS "serviceVisitLegacyLocation_sourceObservation_check";
ALTER TABLE "serviceVisitLegacyLocation"
  ADD CONSTRAINT "serviceVisitLegacyLocation_sourceObservation_check"
  CHECK ((("sourceSnapshot" IS NULL AND "sourceObservedAt" IS NULL) OR
    ("sourceSnapshot" IS NOT NULL AND "sourceObservedAt" IS NOT NULL AND
      jsonb_typeof("sourceSnapshot") = 'object' AND
      "sourceSnapshot"->>'resolutionStatus' IN ('resolved', 'unresolved_legacy', 'archived') AND
      jsonb_typeof("sourceSnapshot"->'address') = 'object' AND
      jsonb_typeof("sourceSnapshot"->'active') = 'boolean' AND
      jsonb_typeof("sourceSnapshot"->'name') = 'string' AND
      jsonb_typeof("sourceSnapshot"->'timezone') = 'string')) IS TRUE);
