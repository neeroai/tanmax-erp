-- Service visits (.ai/specs/2026-12-02-service-visits.md). A visit is one trip
-- to a customer's site, beside serviceJob: it never posts to the ledger. Every
-- rule is enforced here so no writer can skip it.

DO $$ BEGIN
  CREATE TYPE "serviceVisitKind" AS ENUM ('Measurement', 'Installation', 'Service', 'Delivery', 'Pickup');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "serviceVisitSlot" AS ENUM ('Morning', 'Afternoon', 'Day');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "serviceVisitStatus" AS ENUM (
    'Pending', 'Scheduled', 'In Progress', 'To Validate', 'Completed', 'Not Done', 'Cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A crew is a group of employees. A contractor's crew has a supplier and no
-- members: its people have no user.
CREATE TABLE IF NOT EXISTS "crew" (
    "id" TEXT NOT NULL DEFAULT id('crew'),
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "groupId" TEXT REFERENCES "group"("id") ON DELETE SET NULL,
    "supplierId" TEXT REFERENCES "supplier"("id") ON DELETE SET NULL,
    "phone" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "crew_name_key" UNIQUE ("name", "companyId"),
    CONSTRAINT "crew_name_check" CHECK (btrim("name") <> '')
);

CREATE INDEX IF NOT EXISTS "crew_companyId_idx" ON "crew" ("companyId");
CREATE INDEX IF NOT EXISTS "crew_groupId_idx" ON "crew" ("groupId");
CREATE INDEX IF NOT EXISTS "crew_supplierId_idx" ON "crew" ("supplierId");
CREATE INDEX IF NOT EXISTS "crew_createdBy_idx" ON "crew" ("createdBy");

-- What a company sells as a visit. The kind carries the rules; the rest is
-- configuration.
CREATE TABLE IF NOT EXISTS "serviceVisitType" (
    "id" TEXT NOT NULL DEFAULT id('svt'),
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "serviceVisitKind" NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 120,
    "wholeDay" BOOLEAN NOT NULL DEFAULT FALSE,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "serviceVisitType_name_key" UNIQUE ("name", "companyId"),
    CONSTRAINT "serviceVisitType_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "serviceVisitType_durationMinutes_check" CHECK ("durationMinutes" > 0)
);

CREATE INDEX IF NOT EXISTS "serviceVisitType_companyId_idx" ON "serviceVisitType" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitType_createdBy_idx" ON "serviceVisitType" ("createdBy");

CREATE TABLE IF NOT EXISTS "serviceVisit" (
    "id" TEXT NOT NULL DEFAULT id('sv'),
    "companyId" TEXT NOT NULL,
    "visitTypeId" TEXT NOT NULL,
    "status" "serviceVisitStatus" NOT NULL DEFAULT 'Pending',
    "customerId" TEXT NOT NULL REFERENCES "customer"("id") ON DELETE RESTRICT,
    "customerLocationId" TEXT REFERENCES "customerLocation"("id") ON DELETE SET NULL,
    "customerContactId" TEXT REFERENCES "customerContact"("id") ON DELETE SET NULL,
    "visitDate" DATE NOT NULL,
    "slot" "serviceVisitSlot" NOT NULL,
    "crewId" TEXT,
    "salesOrderId" TEXT REFERENCES "salesOrder"("id") ON DELETE RESTRICT,
    "jobId" TEXT REFERENCES "job"("id") ON DELETE SET NULL,
    "shipmentId" TEXT REFERENCES "shipment"("id") ON DELETE SET NULL,
    "serviceJobId" TEXT,
    "billable" BOOLEAN NOT NULL DEFAULT FALSE,
    "notes" TEXT,
    "reason" TEXT,
    -- The visit this one replaces: the old one keeps its slot until decided.
    "rescheduledFromId" TEXT,
    "customerConfirmedAt" TIMESTAMP WITH TIME ZONE,
    "startedAt" TIMESTAMP WITH TIME ZONE,
    "arrivedAt" TIMESTAMP WITH TIME ZONE,
    "finishedAt" TIMESTAMP WITH TIME ZONE,
    "validatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "validatedAt" TIMESTAMP WITH TIME ZONE,
    "rating" SMALLINT,
    "comment" TEXT,
    "signaturePath" TEXT,
    "signedByName" TEXT,
    "customFields" JSONB,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "serviceVisit_visitTypeId_fkey"
        FOREIGN KEY ("visitTypeId", "companyId") REFERENCES "serviceVisitType"("id", "companyId") ON DELETE RESTRICT,
    CONSTRAINT "serviceVisit_crewId_fkey"
        FOREIGN KEY ("crewId", "companyId") REFERENCES "crew"("id", "companyId") ON DELETE RESTRICT,
    CONSTRAINT "serviceVisit_serviceJobId_fkey"
        FOREIGN KEY ("serviceJobId", "companyId") REFERENCES "serviceJob"("id", "companyId") ON DELETE RESTRICT,
    CONSTRAINT "serviceVisit_rescheduledFromId_fkey"
        FOREIGN KEY ("rescheduledFromId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE RESTRICT,
    CONSTRAINT "serviceVisit_weekday_check" CHECK (EXTRACT(ISODOW FROM "visitDate") <= 5),
    CONSTRAINT "serviceVisit_reason_check"
        CHECK ("status" NOT IN ('Cancelled', 'Not Done') OR btrim(COALESCE("reason", '')) <> ''),
    CONSTRAINT "serviceVisit_serviceJob_check" CHECK ("billable" OR "serviceJobId" IS NULL),
    CONSTRAINT "serviceVisit_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "serviceVisit_validation_check"
        CHECK (("validatedBy" IS NULL) = ("validatedAt" IS NULL))
);

-- One visit per crew and half day; a whole day takes both halves.
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisit_crew_morning_key"
    ON "serviceVisit" ("companyId", "crewId", "visitDate")
    WHERE "crewId" IS NOT NULL AND "slot" IN ('Morning', 'Day')
      AND "status" NOT IN ('Cancelled', 'Not Done');
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisit_crew_afternoon_key"
    ON "serviceVisit" ("companyId", "crewId", "visitDate")
    WHERE "crewId" IS NOT NULL AND "slot" IN ('Afternoon', 'Day')
      AND "status" NOT IN ('Cancelled', 'Not Done');
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisit_serviceJobId_key"
    ON "serviceVisit" ("serviceJobId", "companyId") WHERE "serviceJobId" IS NOT NULL;
-- One open change per visit.
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisit_rescheduledFromId_key"
    ON "serviceVisit" ("rescheduledFromId", "companyId")
    WHERE "rescheduledFromId" IS NOT NULL AND "status" <> 'Cancelled';

CREATE INDEX IF NOT EXISTS "serviceVisit_companyId_visitDate_idx" ON "serviceVisit" ("companyId", "visitDate");
CREATE INDEX IF NOT EXISTS "serviceVisit_status_idx" ON "serviceVisit" ("status", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisit_visitTypeId_idx" ON "serviceVisit" ("visitTypeId");
CREATE INDEX IF NOT EXISTS "serviceVisit_crewId_idx" ON "serviceVisit" ("crewId");
CREATE INDEX IF NOT EXISTS "serviceVisit_customerId_idx" ON "serviceVisit" ("customerId");
CREATE INDEX IF NOT EXISTS "serviceVisit_customerLocationId_idx" ON "serviceVisit" ("customerLocationId");
CREATE INDEX IF NOT EXISTS "serviceVisit_customerContactId_idx" ON "serviceVisit" ("customerContactId");
CREATE INDEX IF NOT EXISTS "serviceVisit_salesOrderId_idx" ON "serviceVisit" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "serviceVisit_jobId_idx" ON "serviceVisit" ("jobId");
CREATE INDEX IF NOT EXISTS "serviceVisit_shipmentId_idx" ON "serviceVisit" ("shipmentId");
CREATE INDEX IF NOT EXISTS "serviceVisit_validatedBy_idx" ON "serviceVisit" ("validatedBy");
CREATE INDEX IF NOT EXISTS "serviceVisit_createdBy_idx" ON "serviceVisit" ("createdBy");

-- One row per measured or installed piece.
CREATE TABLE IF NOT EXISTS "serviceVisitPiece" (
    "id" TEXT NOT NULL DEFAULT id('svp'),
    "companyId" TEXT NOT NULL,
    "serviceVisitId" TEXT NOT NULL,
    "salesOrderLineId" TEXT REFERENCES "salesOrderLine"("id") ON DELETE SET NULL,
    "label" TEXT NOT NULL,
    "area" TEXT,
    "width" NUMERIC NOT NULL,
    "height" NUMERIC NOT NULL,
    "attributes" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "serviceVisitPiece_serviceVisitId_fkey"
        FOREIGN KEY ("serviceVisitId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE CASCADE,
    CONSTRAINT "serviceVisitPiece_label_check" CHECK (btrim("label") <> ''),
    CONSTRAINT "serviceVisitPiece_size_check" CHECK ("width" > 0 AND "height" > 0)
);

CREATE INDEX IF NOT EXISTS "serviceVisitPiece_companyId_idx" ON "serviceVisitPiece" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitPiece_serviceVisitId_idx" ON "serviceVisitPiece" ("serviceVisitId");
CREATE INDEX IF NOT EXISTS "serviceVisitPiece_salesOrderLineId_idx" ON "serviceVisitPiece" ("salesOrderLineId");
CREATE INDEX IF NOT EXISTS "serviceVisitPiece_createdBy_idx" ON "serviceVisitPiece" ("createdBy");

-- The log of a visit: written by the trigger below, never edited.
CREATE TABLE IF NOT EXISTS "serviceVisitEvent" (
    "id" TEXT NOT NULL DEFAULT id('sve'),
    "companyId" TEXT NOT NULL,
    "serviceVisitId" TEXT NOT NULL,
    "fromStatus" "serviceVisitStatus",
    "status" "serviceVisitStatus" NOT NULL,
    "reason" TEXT,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "serviceVisitEvent_serviceVisitId_fkey"
        FOREIGN KEY ("serviceVisitId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "serviceVisitEvent_companyId_idx" ON "serviceVisitEvent" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitEvent_serviceVisitId_idx" ON "serviceVisitEvent" ("serviceVisitId");
CREATE INDEX IF NOT EXISTS "serviceVisitEvent_createdBy_idx" ON "serviceVisitEvent" ("createdBy");

CREATE OR REPLACE FUNCTION service_visit_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_kind "serviceVisitKind";
  v_order "salesOrder"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" IN ('Completed', 'Cancelled', 'Not Done') THEN
      RAISE EXCEPTION 'VISIT_CLOSED: a closed visit does not change' USING ERRCODE = '23514';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (CASE OLD."status"
        WHEN 'Pending' THEN NEW."status" IN ('Scheduled', 'Cancelled')
        WHEN 'Scheduled' THEN NEW."status" IN ('In Progress', 'Not Done', 'Cancelled')
        WHEN 'In Progress' THEN NEW."status" IN ('To Validate', 'Not Done')
        WHEN 'To Validate' THEN NEW."status" IN ('Completed', 'In Progress')
        ELSE FALSE END) THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: a visit does not go from % to %', OLD."status", NEW."status" USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."status" <> 'Pending' THEN
    RAISE EXCEPTION 'VISIT_STARTS_PENDING: a visit is scheduled before it moves' USING ERRCODE = '23514';
  END IF;

  SELECT "kind" INTO v_kind FROM "serviceVisitType"
   WHERE "id" = NEW."visitTypeId" AND "companyId" = NEW."companyId";

  IF NEW."salesOrderId" IS NOT NULL THEN
    -- The order's lock makes the two checks below hold under concurrency.
    SELECT * INTO v_order FROM "salesOrder"
     WHERE "id" = NEW."salesOrderId" AND "companyId" = NEW."companyId" FOR UPDATE;
    IF NOT FOUND OR v_order."customerId" <> NEW."customerId" THEN
      RAISE EXCEPTION 'VISIT_OTHER_CUSTOMER: the order is not of this customer' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "customer" c WHERE c."id" = NEW."customerId" AND c."companyId" = NEW."companyId")
     OR (NEW."customerLocationId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "customerLocation" l WHERE l."id" = NEW."customerLocationId" AND l."customerId" = NEW."customerId"))
     OR (NEW."customerContactId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "customerContact" c WHERE c."id" = NEW."customerContactId" AND c."customerId" = NEW."customerId")) THEN
    RAISE EXCEPTION 'VISIT_OTHER_CUSTOMER: the site or the contact is not of this customer' USING ERRCODE = '23514';
  END IF;

  IF v_kind = 'Installation' AND NEW."salesOrderId" IS NOT NULL
     AND NEW."status" NOT IN ('Cancelled', 'Not Done')
     AND (TG_OP = 'INSERT' OR NEW."salesOrderId" IS DISTINCT FROM OLD."salesOrderId"
          OR NEW."visitTypeId" <> OLD."visitTypeId") THEN
    IF v_order."status" <> 'Ready' OR v_order."customFields"->>'tipo' = 'base' THEN
      RAISE EXCEPTION 'VISIT_ORDER_NOT_READY: the order is not ready to install' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "serviceVisit" s JOIN "serviceVisitType" t ON t."id" = s."visitTypeId" AND t."companyId" = s."companyId"
       WHERE s."companyId" = NEW."companyId" AND s."salesOrderId" = NEW."salesOrderId" AND s."id" <> NEW."id"
         AND t."kind" = 'Measurement' AND s."status" NOT IN ('Completed', 'Cancelled', 'Not Done')) THEN
      RAISE EXCEPTION 'VISIT_MEASUREMENT_OPEN: the order has an open measurement' USING ERRCODE = '23514';
    END IF;
    -- A change replaces its own visit, so that one does not count.
    IF EXISTS (
      SELECT 1 FROM "serviceVisit" s JOIN "serviceVisitType" t ON t."id" = s."visitTypeId" AND t."companyId" = s."companyId"
       WHERE s."companyId" = NEW."companyId" AND s."salesOrderId" = NEW."salesOrderId" AND s."id" <> NEW."id"
         AND s."id" IS DISTINCT FROM NEW."rescheduledFromId"
         AND t."kind" = 'Installation' AND s."status" NOT IN ('Cancelled', 'Not Done')) THEN
      RAISE EXCEPTION 'VISIT_INSTALLATION_OPEN: the order already has an installation' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;

  IF NEW."status" = 'Completed' AND OLD."status" = 'To Validate' THEN
    IF NEW."validatedBy" IS NULL THEN
      RAISE EXCEPTION 'VISIT_NOT_VALIDATED: a visit closes with who validated it' USING ERRCODE = '23514';
    END IF;
    IF v_kind IN ('Measurement', 'Installation') AND NOT EXISTS (
      SELECT 1 FROM "serviceVisitPiece" p
       WHERE p."serviceVisitId" = NEW."id" AND p."companyId" = NEW."companyId") THEN
      RAISE EXCEPTION 'VISIT_WITHOUT_PIECES: a measurement or an installation closes with its pieces' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "crew" c JOIN "membership" m ON m."groupId" = c."groupId"
       WHERE c."id" = NEW."crewId" AND c."companyId" = NEW."companyId"
         AND m."memberUserId" = NEW."validatedBy") THEN
      RAISE EXCEPTION 'VISIT_OWN_CREW: nobody validates the visit of their own crew' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_guard"
  BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW EXECUTE FUNCTION service_visit_guard();

-- Deferred: authorizing moves the visit and records the decision in one
-- transaction, in either order.
CREATE OR REPLACE FUNCTION service_visit_authorization_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "approvalRule" r
              WHERE r."companyId" = NEW."companyId" AND r."documentType" = 'serviceVisit' AND r."enabled")
     AND NOT EXISTS (SELECT 1 FROM "approvalRequest" a
                      WHERE a."companyId" = NEW."companyId" AND a."documentType" = 'serviceVisit'
                        AND a."documentId" = NEW."id" AND a."status" = 'Approved') THEN
    RAISE EXCEPTION 'VISIT_NOT_AUTHORIZED: the visit needs its authorization' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_authorization_guard" ON "serviceVisit";
CREATE CONSTRAINT TRIGGER "serviceVisit_authorization_guard"
  AFTER UPDATE OF "status" ON "serviceVisit"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."status" = 'Scheduled' AND OLD."status" = 'Pending')
  EXECUTE FUNCTION service_visit_authorization_guard();

-- A change that gets its slot closes the visit it replaces.
CREATE OR REPLACE FUNCTION service_visit_replace()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status "serviceVisitStatus";
BEGIN
  SELECT "status" INTO v_status FROM "serviceVisit"
   WHERE "id" = NEW."rescheduledFromId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF v_status IN ('In Progress', 'To Validate', 'Completed') THEN
    RAISE EXCEPTION 'VISIT_REPLACED_STARTED: the visit to replace already started' USING ERRCODE = '23514';
  END IF;
  UPDATE "serviceVisit" SET "status" = 'Cancelled', "reason" = 'Rescheduled',
      "updatedBy" = NEW."updatedBy", "updatedAt" = NOW()
   WHERE "id" = NEW."rescheduledFromId" AND "companyId" = NEW."companyId"
     AND "status" IN ('Pending', 'Scheduled');
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_replace" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_replace"
  AFTER UPDATE OF "status" ON "serviceVisit"
  FOR EACH ROW
  WHEN (NEW."status" = 'Scheduled' AND OLD."status" = 'Pending' AND NEW."rescheduledFromId" IS NOT NULL)
  EXECUTE FUNCTION service_visit_replace();

CREATE OR REPLACE FUNCTION service_visit_log()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."status" = OLD."status" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "serviceVisitEvent" ("companyId", "serviceVisitId", "fromStatus", "status", "reason", "createdBy")
  VALUES (NEW."companyId", NEW."id", CASE WHEN TG_OP = 'UPDATE' THEN OLD."status" END, NEW."status",
    CASE WHEN NEW."status" IN ('Cancelled', 'Not Done') THEN NEW."reason"
         WHEN NEW."status" = 'In Progress' THEN NEW."comment" END,
    COALESCE(NEW."updatedBy", NEW."createdBy"));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_log" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_log"
  AFTER INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW EXECUTE FUNCTION service_visit_log();

CREATE OR REPLACE FUNCTION service_visit_piece_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row "serviceVisitPiece"%ROWTYPE;
BEGIN
  v_row := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- The visit is gone while its own delete cascades here.
  IF EXISTS (SELECT 1 FROM "serviceVisit" s
              WHERE s."id" = v_row."serviceVisitId" AND s."companyId" = v_row."companyId"
                AND s."status" IN ('Completed', 'Cancelled', 'Not Done')) THEN
    RAISE EXCEPTION 'VISIT_CLOSED: a closed visit does not change' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitPiece_guard" ON "serviceVisitPiece";
CREATE TRIGGER "serviceVisitPiece_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitPiece"
  FOR EACH ROW EXECUTE FUNCTION service_visit_piece_guard();

CREATE OR REPLACE FUNCTION service_visit_event_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'VISIT_LOG_IMMUTABLE: the log of a visit is not edited' USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitEvent_immutable" ON "serviceVisitEvent";
CREATE TRIGGER "serviceVisitEvent_immutable"
  BEFORE UPDATE ON "serviceVisitEvent"
  FOR EACH ROW EXECUTE FUNCTION service_visit_event_immutable();

REVOKE ALL ON FUNCTION service_visit_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_authorization_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_replace() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_log() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_piece_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_event_immutable() FROM PUBLIC, anon, authenticated;

-- One waiting request per visit; one approval.
CREATE UNIQUE INDEX IF NOT EXISTS "approvalRequest_serviceVisit_pending_key"
    ON "approvalRequest" ("companyId", "documentId")
    WHERE "status" = 'Pending' AND "documentType" = 'serviceVisit';
