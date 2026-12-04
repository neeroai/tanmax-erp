// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { readOfficeVisitRequestAttachment } from "../../app/modules/service/service.visit-attachment-reader";

it("serves only the requested company's verified bytes and detects a modified object", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const copy = { id: 'copy', companyId: 'company-a', requestId: 'request', sourceAttachmentId: 'observation',
    objectKey: `company-a/service-visit-request/request/observation/${digest}`, sha256: digest, bytes: bytes.length };
  const observed = { id: 'observation', companyId: 'company-a', requestId: 'request', mediaType: 'image/png' };
  let stored = bytes;
  const client = { from(table: string) {
    const filters: [string, unknown][] = [];
    return { select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; },
      async maybeSingle() { const row: Record<string, unknown> = table === 'serviceVisitSourceAttachmentCopy' ? copy : observed;
        return { data: filters.every(([key, value]) => row[key] === value) ? row : null, error: null }; } };
  }, storage: { from(bucket: string) { return { async download(path: string) {
    expect(bucket).toBe('company-a'); expect(path).toBe(copy.objectKey);
    return { data: new Blob([stored.slice().buffer as ArrayBuffer]), error: null };
  } }; } } } as unknown as SupabaseClient;
  expect((await readOfficeVisitRequestAttachment(client, 'company-a', 'request', 'copy'))?.mime).toBe('image/png');
  expect(await readOfficeVisitRequestAttachment(client, 'company-b', 'request', 'copy')).toBeNull();
  expect(await readOfficeVisitRequestAttachment(client, 'company-a', 'another-request', 'copy')).toBeNull();
  stored = new Uint8Array(bytes.length).fill(3);
  expect(await readOfficeVisitRequestAttachment(client, 'company-a', 'request', 'copy')).toBeNull();
});

const { authorizeMock, systemMock } = vi.hoisted(() => ({ authorizeMock: vi.fn(), systemMock: vi.fn() }));
vi.mock('@carbon/auth/auth.server', () => ({ authorize: authorizeMock }));
vi.mock('@carbon/auth/client.server', () => ({ getCarbonServiceRole: systemMock }));
import { loader } from '../../app/routes/file+/service-visit-request+/$requestId.attachment.$copyId';

it("checks office permission and session before acquiring a service-role client", async () => {
  const args = { request: new Request('https://example.invalid/'), params: { requestId: 'request', copyId: 'copy' }, context: {} } as never;
  authorizeMock.mockReset(); systemMock.mockReset();
  authorizeMock.mockRejectedValueOnce(new Response(null, { status: 403 }));
  await expect(loader(args)).rejects.toMatchObject({ status: 403 });
  expect(authorizeMock).toHaveBeenCalledWith(expect.any(Request), { 'service.visits': 'Edit' });
  expect(systemMock).not.toHaveBeenCalled();
  authorizeMock.mockResolvedValueOnce({ caller: 'api-key', role: 'employee', companyId: 'company-a' });
  expect((await loader(args)).status).toBe(403);
  expect(systemMock).not.toHaveBeenCalled();
  authorizeMock.mockResolvedValueOnce({ caller: 'session', role: 'employee', companyId: 'company-b' });
  // The only stored copy belongs to company-a, so company-b's read finds no row.
  const reads: [string, unknown][][] = [];
  systemMock.mockReturnValue({ from() {
    const filters: [string, unknown][] = [];
    return { select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; },
      async maybeSingle() { reads.push(filters); return { data: filters.every(([key, value]) => key !== 'companyId' || value === 'company-a') ? { id: 'copy', companyId: 'company-a' } : null, error: null }; } };
  } });
  expect((await loader(args)).status).toBe(404);
  expect(reads).toEqual([[['id', 'copy'], ['requestId', 'request'], ['companyId', 'company-b']]]);
});
