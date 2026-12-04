-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Restrictive policies intersect the existing company-bucket grant. They do
-- not create access to a bucket, and leave every other prefix untouched.
-- The visit SELECT runs under the caller's RLS, including the office/crew rule.
DROP POLICY IF EXISTS "Visit files require visit visibility" ON storage.objects;
CREATE POLICY "Visit files require visit visibility" ON storage.objects AS RESTRICTIVE
FOR SELECT USING (
  NOT starts_with(name, bucket_id || '/service-visit/') OR EXISTS (
    SELECT 1 FROM public."serviceVisit" v
     WHERE v."companyId" = bucket_id AND v.id = split_part(name, '/', 3)
  )
);

-- Field uploads are allowed only for the assigned crew while work is in
-- progress. An office editor may write the same open visit, but a View-only
-- office reader cannot change files. Closed evidence is not mutable.
DROP POLICY IF EXISTS "Visit uploads require active work" ON storage.objects;
CREATE POLICY "Visit uploads require active work" ON storage.objects AS RESTRICTIVE
FOR INSERT WITH CHECK (
  NOT starts_with(name, bucket_id || '/service-visit/') OR EXISTS (
    SELECT 1 FROM public."serviceVisit" v
     WHERE v."companyId" = bucket_id AND v.id = split_part(name, '/', 3)
       AND v.status = 'In Progress'
       AND (v."companyId" = ANY (get_companies_with_employee_permission('service.visits_update'))
         OR service_visit_is_crew_member(v."companyId", v."crewId"))
  )
);
DROP POLICY IF EXISTS "Visit file updates require active work" ON storage.objects;
CREATE POLICY "Visit file updates require active work" ON storage.objects AS RESTRICTIVE
FOR UPDATE USING (
  NOT starts_with(name, bucket_id || '/service-visit/') OR EXISTS (
    SELECT 1 FROM public."serviceVisit" v
     WHERE v."companyId" = bucket_id AND v.id = split_part(name, '/', 3)
       AND v.status = 'In Progress'
       AND (v."companyId" = ANY (get_companies_with_employee_permission('service.visits_update'))
         OR service_visit_is_crew_member(v."companyId", v."crewId"))
  )
) WITH CHECK (
  NOT starts_with(name, bucket_id || '/service-visit/') OR EXISTS (
    SELECT 1 FROM public."serviceVisit" v
     WHERE v."companyId" = bucket_id AND v.id = split_part(name, '/', 3)
       AND v.status = 'In Progress'
       AND (v."companyId" = ANY (get_companies_with_employee_permission('service.visits_update'))
         OR service_visit_is_crew_member(v."companyId", v."crewId"))
  )
);
DROP POLICY IF EXISTS "Visit file deletes require active work" ON storage.objects;
CREATE POLICY "Visit file deletes require active work" ON storage.objects AS RESTRICTIVE
FOR DELETE USING (
  NOT starts_with(name, bucket_id || '/service-visit/') OR EXISTS (
    SELECT 1 FROM public."serviceVisit" v
     WHERE v."companyId" = bucket_id AND v.id = split_part(name, '/', 3)
       AND v.status = 'In Progress'
       AND (v."companyId" = ANY (get_companies_with_employee_permission('service.visits_update'))
         OR service_visit_is_crew_member(v."companyId", v."crewId"))
  )
);
