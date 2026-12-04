-- SPDX-License-Identifier: AGPL-3.0-only
-- Identity and opaque-link storage only. No public writer or sign-in route is
-- installed by this migration; a source identity and its phone must still be
-- independently verified before a link can be issued or consumed.
CREATE TABLE IF NOT EXISTS "serviceVisitTechnicianIdentity" (
  id text NOT NULL DEFAULT id('svti'),
  "companyId" text NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "employeeId" text NOT NULL,
  "legacyBackofficeUserId" uuid NOT NULL,
  "legacyAuthUserId" uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"(id) ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY (id, "companyId"),
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employee"(id, "companyId") ON DELETE RESTRICT,
  -- Tanmax staff provisioning preserves the source Auth UUID as the Carbon user ID.
  CONSTRAINT "serviceVisitTechnicianIdentity_auth_user_match" CHECK ("employeeId" = "legacyAuthUserId"::text)
);
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentity_active_employee_key" ON "serviceVisitTechnicianIdentity" ("companyId", "employeeId") WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentity_active_legacy_user_key" ON "serviceVisitTechnicianIdentity" ("companyId", "legacyBackofficeUserId") WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentity_active_legacy_auth_key" ON "serviceVisitTechnicianIdentity" ("companyId", "legacyAuthUserId") WHERE active;
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentity_createdBy_idx" ON "serviceVisitTechnicianIdentity" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentity_updatedBy_idx" ON "serviceVisitTechnicianIdentity" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitTechnicianIdentity" ENABLE ROW LEVEL SECURITY;

-- Raw links are never stored. One nonterminal link per identity forces a new
-- issue operation to revoke its predecessor atomically, including expired links.
CREATE TABLE IF NOT EXISTS "serviceVisitTechnicianAccess" (
  id text NOT NULL DEFAULT id('svta'),
  "companyId" text NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "identityId" text NOT NULL,
  "tokenHash" text NOT NULL CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  "phoneSnapshot" text NOT NULL CHECK (length(btrim("phoneSnapshot")) BETWEEN 1 AND 40),
  "expiresAt" timestamptz NOT NULL,
  "consumedAt" timestamptz,
  "revokedAt" timestamptz,
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"(id) ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY (id, "companyId"),
  FOREIGN KEY ("identityId", "companyId") REFERENCES "serviceVisitTechnicianIdentity"(id, "companyId") ON DELETE RESTRICT,
  UNIQUE ("tokenHash"),
  CHECK ("expiresAt" > "createdAt"),
  CHECK ("consumedAt" IS NULL OR "revokedAt" IS NULL),
  CHECK ("consumedAt" IS NULL OR "consumedAt" >= "createdAt"),
  CHECK ("revokedAt" IS NULL OR "revokedAt" >= "createdAt")
);
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitTechnicianAccess_open_key"
  ON "serviceVisitTechnicianAccess" ("companyId", "identityId")
  WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianAccess_createdBy_idx" ON "serviceVisitTechnicianAccess" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianAccess_updatedBy_idx" ON "serviceVisitTechnicianAccess" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitTechnicianAccess" ENABLE ROW LEVEL SECURITY;

-- Metadata-only audit, written by the same transaction as each state change.
-- The link identifier is not a bearer token and is intentionally not a foreign
-- key to the secret table, which is excluded from backup exports.
CREATE TABLE IF NOT EXISTS "serviceVisitTechnicianIdentityEvent" (
  id text NOT NULL DEFAULT id('svte'),
  "companyId" text NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "identityId" text NOT NULL,
  "accessId" text,
  "eventType" text NOT NULL CHECK ("eventType" IN ('identity_linked', 'identity_deactivated', 'link_issued', 'link_consumed', 'link_revoked')),
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"(id) ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY (id, "companyId"),
  FOREIGN KEY ("identityId", "companyId") REFERENCES "serviceVisitTechnicianIdentity"(id, "companyId") ON DELETE CASCADE,
  CHECK ("updatedBy" IS NULL AND "updatedAt" IS NULL),
  CHECK (("eventType" IN ('identity_linked', 'identity_deactivated') AND "accessId" IS NULL)
    OR ("eventType" IN ('link_issued', 'link_consumed', 'link_revoked') AND "accessId" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentityEvent_identity_idx" ON "serviceVisitTechnicianIdentityEvent" ("identityId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentityEvent_createdBy_idx" ON "serviceVisitTechnicianIdentityEvent" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitTechnicianIdentityEvent_updatedBy_idx" ON "serviceVisitTechnicianIdentityEvent" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitTechnicianIdentityEvent" ENABLE ROW LEVEL SECURITY;

-- A pending link must never silently change its target when a reconciliation
-- is edited. A different identity requires a new mapping and revocation of
-- the old links; the future operations perform and audit that transition.
CREATE OR REPLACE FUNCTION public.service_visit_technician_identity_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.id, NEW."companyId", NEW."employeeId", NEW."legacyBackofficeUserId", NEW."legacyAuthUserId", NEW."createdBy", NEW."createdAt")
    IS DISTINCT FROM (OLD.id, OLD."companyId", OLD."employeeId", OLD."legacyBackofficeUserId", OLD."legacyAuthUserId", OLD."createdBy", OLD."createdAt") THEN
    RAISE EXCEPTION 'TECHNICIAN_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NOT OLD.active AND NEW.active THEN
    RAISE EXCEPTION 'TECHNICIAN_IDENTITY_INACTIVE' USING ERRCODE = '23514';
  END IF;
  IF OLD.active AND NOT NEW.active THEN
    IF NEW."updatedBy" IS NULL THEN
      RAISE EXCEPTION 'TECHNICIAN_ACTOR_REQUIRED' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM "serviceVisitTechnicianAccess"
      WHERE "identityId" = OLD.id AND "companyId" = OLD."companyId" AND "consumedAt" IS NULL AND "revokedAt" IS NULL FOR UPDATE;
    IF FOUND THEN RAISE EXCEPTION 'TECHNICIAN_OPEN_LINK' USING ERRCODE = '23514'; END IF;
    NEW."updatedAt" := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_visit_technician_identity_immutable ON "serviceVisitTechnicianIdentity";
CREATE TRIGGER service_visit_technician_identity_immutable
  BEFORE UPDATE ON "serviceVisitTechnicianIdentity"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_identity_immutable();

CREATE OR REPLACE FUNCTION public.service_visit_technician_access_identity_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_active boolean;
BEGIN
  SELECT active INTO v_active FROM "serviceVisitTechnicianIdentity"
    WHERE id = NEW."identityId" AND "companyId" = NEW."companyId" FOR SHARE;
  IF v_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'TECHNICIAN_IDENTITY_INACTIVE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_visit_technician_access_identity_guard ON "serviceVisitTechnicianAccess";
CREATE TRIGGER service_visit_technician_access_identity_guard
  BEFORE INSERT ON "serviceVisitTechnicianAccess"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_access_identity_guard();

CREATE OR REPLACE FUNCTION public.service_visit_technician_access_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_now timestamptz := clock_timestamp();
BEGIN
  IF (NEW.id, NEW."companyId", NEW."identityId", NEW."tokenHash", NEW."phoneSnapshot", NEW."expiresAt", NEW."createdBy", NEW."createdAt")
    IS DISTINCT FROM (OLD.id, OLD."companyId", OLD."identityId", OLD."tokenHash", OLD."phoneSnapshot", OLD."expiresAt", OLD."createdBy", OLD."createdAt")
    OR OLD."consumedAt" IS NOT NULL OR OLD."revokedAt" IS NOT NULL
    OR (NEW."consumedAt" IS NULL AND NEW."revokedAt" IS NULL) THEN
    RAISE EXCEPTION 'TECHNICIAN_ACCESS_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NEW."updatedBy" IS NULL THEN
    RAISE EXCEPTION 'TECHNICIAN_ACTOR_REQUIRED' USING ERRCODE = '23514';
  END IF;
  NEW."updatedAt" := v_now;
  IF NEW."consumedAt" IS NOT NULL THEN
    IF OLD."expiresAt" <= v_now THEN
      RAISE EXCEPTION 'TECHNICIAN_ACCESS_EXPIRED' USING ERRCODE = '23514';
    END IF;
    NEW."consumedAt" := v_now;
  END IF;
  IF NEW."revokedAt" IS NOT NULL THEN NEW."revokedAt" := v_now; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_visit_technician_access_immutable ON "serviceVisitTechnicianAccess";
CREATE TRIGGER service_visit_technician_access_immutable
  BEFORE UPDATE ON "serviceVisitTechnicianAccess"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_access_immutable();

CREATE OR REPLACE FUNCTION public.service_visit_technician_audit()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_event text; v_identity text; v_access text; v_actor text;
BEGIN
  IF TG_TABLE_NAME = 'serviceVisitTechnicianIdentity' THEN
    v_identity := NEW.id;
    IF TG_OP = 'INSERT' THEN v_event := 'identity_linked'; v_actor := NEW."createdBy";
    ELSIF OLD.active AND NOT NEW.active THEN v_event := 'identity_deactivated'; v_actor := NEW."updatedBy";
    ELSE RETURN NEW; END IF;
  ELSE
    v_identity := NEW."identityId"; v_access := NEW.id;
    IF TG_OP = 'INSERT' THEN v_event := 'link_issued'; v_actor := NEW."createdBy";
    ELSIF NEW."consumedAt" IS NOT NULL THEN v_event := 'link_consumed'; v_actor := NEW."updatedBy";
    ELSE v_event := 'link_revoked'; v_actor := NEW."updatedBy"; END IF;
  END IF;
  INSERT INTO "serviceVisitTechnicianIdentityEvent" ("companyId", "identityId", "accessId", "eventType", "createdBy")
    VALUES (NEW."companyId", v_identity, v_access, v_event, v_actor);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_visit_technician_identity_audit ON "serviceVisitTechnicianIdentity";
CREATE TRIGGER service_visit_technician_identity_audit AFTER INSERT OR UPDATE ON "serviceVisitTechnicianIdentity"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_audit();
DROP TRIGGER IF EXISTS service_visit_technician_access_audit ON "serviceVisitTechnicianAccess";
CREATE TRIGGER service_visit_technician_access_audit AFTER INSERT OR UPDATE ON "serviceVisitTechnicianAccess"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_audit();

CREATE OR REPLACE FUNCTION public.service_visit_technician_audit_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (current_setting('app.backup_load', true) = 'on'
    OR NOT EXISTS (SELECT 1 FROM "company" WHERE id = OLD."companyId")) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'TECHNICIAN_AUDIT_IMMUTABLE' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS service_visit_technician_audit_immutable ON "serviceVisitTechnicianIdentityEvent";
CREATE TRIGGER service_visit_technician_audit_immutable BEFORE UPDATE OR DELETE ON "serviceVisitTechnicianIdentityEvent"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_technician_audit_immutable();
