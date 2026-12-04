-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Storage RLS decides who may write; this serializes the metadata write with
-- the visit transition so a stale In Progress read cannot edit closed evidence.
-- A storage backend may still need to clean up bytes after a failed write.
CREATE OR REPLACE FUNCTION public.service_visit_storage_lifecycle_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old_bucket text;
  v_old_visit text;
  v_new_bucket text;
  v_new_visit text;
  v_row record;
  v_found integer := 0;
  v_expected integer;
BEGIN
  -- Backup restore copies objects through Storage on another connection; its
  -- service-role JWT cannot inherit the database transaction's backup marker.
  -- Privileged service writers remain trusted and must be audited separately.
  IF current_setting('role', true) = 'service_role' OR auth.role() = 'service_role' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' AND starts_with(OLD.name, OLD.bucket_id || '/service-visit/') THEN
    v_old_bucket := OLD.bucket_id;
    v_old_visit := split_part(OLD.name, '/', 3);
  END IF;
  IF TG_OP <> 'DELETE' AND starts_with(NEW.name, NEW.bucket_id || '/service-visit/') THEN
    v_new_bucket := NEW.bucket_id;
    v_new_visit := split_part(NEW.name, '/', 3);
  END IF;
  v_expected := CASE WHEN v_old_visit IS NULL THEN 0 ELSE 1 END
    + CASE WHEN v_new_visit IS NULL OR (v_new_bucket = v_old_bucket AND v_new_visit = v_old_visit)
      THEN 0 ELSE 1 END;
  FOR v_row IN
    SELECT v.status FROM "serviceVisit" v
    WHERE (v."companyId" = v_old_bucket AND v.id = v_old_visit)
       OR (v."companyId" = v_new_bucket AND v.id = v_new_visit)
    ORDER BY v."companyId", v.id FOR UPDATE
  LOOP
    v_found := v_found + 1;
    IF v_row.status <> 'In Progress' THEN
      RAISE EXCEPTION 'VISIT_CLOSED: evidence can change only while work is in progress'
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF v_found <> v_expected THEN
    RAISE EXCEPTION 'VISIT_NOT_FOUND: evidence needs its own company visit'
      USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_storage_lifecycle_guard" ON storage.objects;
CREATE TRIGGER "serviceVisit_storage_lifecycle_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON storage.objects
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_storage_lifecycle_guard();
