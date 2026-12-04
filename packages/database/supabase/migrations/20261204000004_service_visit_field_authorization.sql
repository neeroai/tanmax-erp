-- SPDX-License-Identifier: AGPL-3.0-only
-- A field action checks current authorization and writes in the same transaction.
-- The actor is supplied only by a trusted server after authenticating its caller.
CREATE OR REPLACE FUNCTION public.service_visit_field_action(
  p_company_id text, p_visit_id text, p_actor text, p_action text,
  p_data jsonb, p_allow_office boolean DEFAULT false
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  visit "serviceVisit"%ROWTYPE;
  member_count integer;
  actor_in_crew boolean;
  crew_active boolean;
  line_found boolean := true;
  piece_found boolean := true;
  affected integer;
  step text;
  token text;
BEGIN
  PERFORM assert_company_access(p_company_id);
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'service operation required' USING ERRCODE = '42501';
  END IF;
  IF p_actor IS NULL OR p_action IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
     OR p_allow_office IS NULL THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: invalid field action' USING ERRCODE = '23514';
  END IF;
  IF p_actor='system' AND NOT p_allow_office THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: a field action requires a person' USING ERRCODE='23514';
  END IF;
  IF p_actor <> 'system' THEN
    PERFORM 1 FROM "user" u WHERE u.id=p_actor AND u.active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_TRANSITION: actor is inactive' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM employee e WHERE e.id=p_actor AND e."companyId"=p_company_id AND e.active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_TRANSITION: employee is inactive' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM "userToCompany" u WHERE u."userId"=p_actor
      AND u."companyId"=p_company_id AND u.role='employee' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_TRANSITION: actor is no longer an employee' USING ERRCODE='23514'; END IF;
  END IF;
  -- Piece writes take their line or piece lock before the visit lock, matching
  -- the existing ERP piece guards and avoiding an inverse lock order.
  IF p_action='piece' AND NULLIF(p_data->>'salesOrderLineId','') IS NOT NULL THEN
    PERFORM 1 FROM "salesOrderLine" l WHERE l.id=p_data->>'salesOrderLineId'
      AND l."companyId"=p_company_id FOR SHARE;
    line_found := FOUND;
  ELSIF p_action='removePiece' THEN
    PERFORM 1 FROM "serviceVisitPiece" p WHERE p.id=p_data->>'pieceId'
      AND p."companyId"=p_company_id AND p."serviceVisitId"=p_visit_id
      AND p.version=(p_data->>'expectedVersion')::integer FOR UPDATE;
    piece_found := FOUND;
  END IF;
  SELECT * INTO visit FROM "serviceVisit" v
    WHERE v.id=p_visit_id AND v."companyId"=p_company_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Crew and nested-membership statements take the same lock before commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || p_company_id, 0));
  SELECT EXISTS (SELECT 1 FROM crew c WHERE c.id=visit."crewId" AND c."companyId"=p_company_id AND c.active)
    INTO crew_active;
  SELECT count(*), COALESCE(bool_or(m.id=p_actor), false) INTO member_count, actor_in_crew
    FROM public.service_visit_crew_member_ids(p_company_id, visit."crewId") m(id)
    JOIN "userToCompany" u ON u."userId"=m.id AND u."companyId"=p_company_id AND u.role='employee';
  IF NOT (crew_active AND actor_in_crew) AND NOT (
    p_allow_office AND p_action='report' AND member_count=0 AND
    (p_actor='system' OR util.access_level(p_actor,NULL,p_company_id,'service.visits') >= 'Edit'::"permissionLevel")
  ) THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: actor is not assigned to this visit' USING ERRCODE='23514';
  END IF;
  IF NOT line_found THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: missing order line' USING ERRCODE='23514';
  END IF;
  IF NOT piece_found THEN RETURN false; END IF;

  IF p_action='report' THEN
    step := p_data->>'step';
    IF p_data->>'from' IS DISTINCT FROM visit.status::text THEN RETURN false; END IF;
    CASE step
      WHEN 'start' THEN
        IF visit.status <> 'Scheduled' THEN RETURN false; END IF;
        UPDATE "serviceVisit" SET status='In Progress', "startedAt"=clock_timestamp(), "updatedBy"=p_actor, "updatedAt"=clock_timestamp()
          WHERE id=p_visit_id AND "companyId"=p_company_id;
      WHEN 'arrive' THEN
        IF visit.status <> 'In Progress' OR visit."arrivedAt" IS NOT NULL THEN RETURN false; END IF;
        UPDATE "serviceVisit" SET "arrivedAt"=clock_timestamp(), "updatedBy"=p_actor, "updatedAt"=clock_timestamp()
          WHERE id=p_visit_id AND "companyId"=p_company_id;
      WHEN 'finish' THEN
        IF visit.status <> 'In Progress' OR visit."arrivedAt" IS NULL THEN RETURN false; END IF;
        UPDATE "serviceVisit" SET status='To Validate', "finishedAt"=clock_timestamp(), "updatedBy"=p_actor, "updatedAt"=clock_timestamp()
          WHERE id=p_visit_id AND "companyId"=p_company_id;
      WHEN 'notDone' THEN
        IF visit.status NOT IN ('Scheduled','In Progress') OR length(btrim(COALESCE(p_data->>'reason',''))) NOT BETWEEN 1 AND 2000 THEN RETURN false; END IF;
        UPDATE "serviceVisit" SET status='Not Done', reason=btrim(p_data->>'reason'), "updatedBy"=p_actor, "updatedAt"=clock_timestamp()
          WHERE id=p_visit_id AND "companyId"=p_company_id;
      ELSE RAISE EXCEPTION 'VISIT_TRANSITION: unknown field step' USING ERRCODE='23514';
    END CASE;
    RETURN true;
  END IF;
  IF visit.status <> 'In Progress' THEN RETURN false; END IF;
  CASE p_action
    WHEN 'checklist' THEN
      PERFORM public.service_visit_mark_checklist(p_company_id,p_visit_id,(p_data->>'position')::integer,(p_data->>'checked')::boolean,p_actor);
      RETURN true;
    WHEN 'piece' THEN
      INSERT INTO "serviceVisitPiece" ("companyId","serviceVisitId",label,area,width,height,"salesOrderLineId","createdBy")
      VALUES (p_company_id,p_visit_id,p_data->>'label',p_data->>'area',(p_data->>'width')::numeric,(p_data->>'height')::numeric,NULLIF(p_data->>'salesOrderLineId',''),p_actor);
      RETURN true;
    WHEN 'removePiece' THEN
      DELETE FROM "serviceVisitPiece" WHERE id=p_data->>'pieceId' AND "companyId"=p_company_id
        AND "serviceVisitId"=p_visit_id AND version=(p_data->>'expectedVersion')::integer;
      GET DIAGNOSTICS affected = ROW_COUNT;
      RETURN affected=1;
    WHEN 'sign' THEN
      token := p_data->>'signatureToken';
      IF token IS NULL OR token !~ '^[A-Za-z0-9_-]{16}$' OR length(btrim(COALESCE(p_data->>'signedByName',''))) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'VISIT_TRANSITION: invalid signature' USING ERRCODE='23514';
      END IF;
      UPDATE "serviceVisit" SET "signaturePath"=p_company_id || '/service-visit/' || p_visit_id || '/signatures/' || token || '.png',
        "signedByName"=btrim(p_data->>'signedByName'), "updatedBy"=p_actor, "updatedAt"=clock_timestamp()
        WHERE id=p_visit_id AND "companyId"=p_company_id AND "signaturePath" IS NULL;
      GET DIAGNOSTICS affected = ROW_COUNT;
      RETURN affected=1;
    ELSE RAISE EXCEPTION 'VISIT_TRANSITION: unknown field action' USING ERRCODE='23514';
  END CASE;
END;
$$;
