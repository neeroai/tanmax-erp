-- The request list uses tenant-scoped keyset pagination with an id tiebreaker.
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_list_cursor_idx"
  ON "serviceVisitRequest" ("companyId", "createdAt" DESC, id DESC);
