// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { storage } from "@carbon/files";
import { beforeEach, expect, it, vi } from "vitest";
import { loader } from "./$id.receipt.$downPaymentId";

vi.mock("@carbon/auth/auth.server", () => ({ authorize: vi.fn() }));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: () => ({})
}));
vi.mock("@carbon/files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@carbon/files")>()),
  storage: vi.fn()
}));

const tables: Record<string, Record<string, unknown>[]> = {
  salesOrder: [
    { id: "order-1", companyId: "company-1" },
    { id: "order-2", companyId: "company-2" }
  ],
  salesOrderDownPayment: [
    {
      id: "dp-1",
      companyId: "company-1",
      salesOrderId: "order-1",
      receiptPath: "company-1/sales-order-down-payments/order-1/a.pdf",
      receiptMimeType: "application/pdf"
    },
    {
      id: "dp-2",
      companyId: "company-2",
      salesOrderId: "order-2",
      receiptPath: "company-2/sales-order-down-payments/order-2/b.pdf",
      receiptMimeType: "application/pdf"
    }
  ]
};

// A client that filters every table by the `.eq` calls it receives.
const fakeClient = {
  from(table: string) {
    let rows = tables[table] ?? [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null })
    };
    return query;
  }
};

const call = (id: string, downPaymentId: string) =>
  loader({
    request: new Request("http://localhost/file/sales-order/x"),
    params: { id, downPaymentId },
    context: {}
  } as unknown as Parameters<typeof loader>[0]);

const download = vi.fn();

beforeEach(() => {
  download.mockReset();
  download.mockResolvedValue({
    data: new Blob(["%PDF"], { type: "application/pdf" }),
    error: null
  });
  vi.mocked(storage).mockReturnValue({
    company: () => ({ download })
  } as unknown as ReturnType<typeof storage>);
  vi.mocked(authorize).mockResolvedValue({
    client: fakeClient,
    companyId: "company-1"
  } as unknown as Awaited<ReturnType<typeof authorize>>);
});

it("refuses another company's order and never reads its file", async () => {
  await expect(call("order-2", "dp-2")).rejects.toMatchObject({ status: 404 });
  expect(download).not.toHaveBeenCalled();
});

it("refuses a receipt that belongs to another order", async () => {
  await expect(call("order-1", "dp-2")).rejects.toMatchObject({ status: 404 });
  expect(download).not.toHaveBeenCalled();
});

it("streams the caller's own receipt with a safe header set", async () => {
  const response = await call("order-1", "dp-1");
  expect(response.headers.get("Content-Type")).toBe("application/pdf");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Content-Disposition")).toBe(
    'inline; filename="receipt-dp-1.pdf"'
  );
  expect(download).toHaveBeenCalledWith(
    "company-1/sales-order-down-payments/order-1/a.pdf"
  );
});
