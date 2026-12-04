// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { expect, it, vi } from 'vitest';
vi.mock('@carbon/env', async (original) => ({ ...(await original<typeof import('@carbon/env')>()), LEGACY_VISITS_BRIDGE_ENABLED: false }));
vi.mock('@carbon/auth/client.server', () => ({ getCarbonServiceRole: vi.fn() }));
import { loader } from '../../app/routes/api+/v1.citas.solicitudes.$requestId.adjuntos.$attachmentId';
import { handleLegacyVisitAttachment } from '../../app/utils/legacy-visits-requests.server';

type Row = Record<string, unknown>;

// An in-memory Carbon project: rows are kept by table and a read returns only those matching its filters.
function carbonProject(tables: Record<string, Row[]>) {
  return { from(table: string) {
    const filters: [string, unknown][] = [];
    let limit = Infinity;
    const rows = () => (tables[table] ?? []).filter((row) => filters.every(([key, value]) => row[key] === value)).slice(0, limit);
    const query = { select() { return query; }, eq(key: string, value: unknown) { filters.push([key, value]); return query; },
      limit(count: number) { limit = count; return query; },
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), count: rows().length, error: null }) };
    return query;
  } };
}

// The legacy project: it knows one signed-in user and counts the tokens it was asked about.
function legacyProject(tables: Record<string, Row[]>) {
  const tokens: string[] = [];
  const project = { ...carbonProject(tables), auth: { async getUser(token: string) {
    tokens.push(token);
    return token === 'synthetic-token' ? { data: { user: { id: 'legacy-user' } }, error: null } : { data: { user: null }, error: { message: 'invalid' } };
  } } };
  return { project, tokens };
}

// A database that answers every lock with one row and the attachment lookup with none, keeping each statement.
function database() {
  const queries: { sql: string; parameters: readonly unknown[] }[] = [];
  const driver = new DummyDriver();
  const connection = {
    async executeQuery(query: { sql: string; parameters: readonly unknown[] }) {
      queries.push(query);
      return { rows: query.sql.includes('FOR SHARE OF r') ? [] : [{ id: 'row', userId: 'row' }] };
    },
    async *streamQuery() {},
    async beginTransaction() {}, async commitTransaction() {}, async rollbackTransaction() {}
  };
  driver.acquireConnection = async () => connection as never;
  const db = new Kysely<never>({ dialect: { createAdapter: () => new PostgresAdapter(), createDriver: () => driver,
    createIntrospector: (kysely) => new PostgresIntrospector(kysely), createQueryCompiler: () => new PostgresQueryCompiler() } });
  return { db, queries };
}

it('checks the legacy bearer and preserves the disabled bridge', async () => {
  const legacy = legacyProject({ clients: [{ id: 'client-a', empresa_id: 'legacy-company', auth_user_id: 'legacy-user', status: 'active' }] });
  const carbon = carbonProject({
    serviceVisitLegacyCustomer: [{ legacyCompanyId: 'legacy-company', customerId: 'customer-a', companyId: 'company-a' }],
    serviceVisitLegacyIdentity: [{ companyId: 'company-a', customerId: 'customer-a', legacyCompanyId: 'legacy-company', legacyUserId: 'legacy-user', legacyClientId: 'client-a', userId: 'account-a' }],
    customerAccount: [{ id: 'account-a', companyId: 'company-a', customerId: 'customer-a', active: true }],
    customer: [{ id: 'customer-a', companyId: 'company-a' }],
    userToCompany: [{ userId: 'account-a', companyId: 'company-a', role: 'customer' }]
  });
  const database_ = database();
  const deps = { legacy: legacy.project, carbon, db: database_.db } as never;
  const ids = { requestId: crypto.randomUUID(), attachmentId: crypto.randomUUID() };
  expect((await handleLegacyVisitAttachment(new Request('https://example.invalid/'), ids, deps)).status).toBe(401);
  expect(legacy.tokens).toEqual([]);
  const rejected = new Request('https://example.invalid/', { headers: { authorization: 'Bearer wrong-token' } });
  expect((await handleLegacyVisitAttachment(rejected, ids, deps)).status).toBe(401);
  expect(database_.queries).toEqual([]);
  const request = new Request('https://example.invalid/', { headers: { authorization: 'Bearer synthetic-token' } });
  expect((await handleLegacyVisitAttachment(request, ids, deps)).status).toBe(404);
  expect(database_.queries.at(-1)?.parameters).toEqual(expect.arrayContaining(['client-a', 'company-a']));
  expect((await loader({ request, params: ids, context: {} } as never)).status).toBe(503);
});
