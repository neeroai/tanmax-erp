// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  companyIdForInboxPath,
  downloadMetaFile,
  readResponseBounded,
  sendResendEmail
} from "./inbox-clients";

vi.mock("@carbon/env", () => ({ getEnv: () => "" }));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: vi.fn()
}));

describe("sendResendEmail", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fails for good without a key: a retry cannot fix the setup", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const sent = await sendResendEmail(
      {
        from: "a@company.example",
        to: ["b@customer.example"],
        cc: [],
        bcc: [],
        subject: "s",
        text: "t",
        html: "<p>t</p>",
        headers: {},
        attachments: []
      },
      "token"
    );
    expect(sent).toMatchObject({ ok: false, status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("readResponseBounded", () => {
  it("reads payloads up to maxBytes", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3, 4]));
        controller.close();
      }
    });
    const res = new Response(stream);
    expect(await readResponseBounded(res, 4)).toEqual(
      new Uint8Array([1, 2, 3, 4])
    );
  });

  it("rejects via Content-Length and cancels the body without reading it", async () => {
    let pulled = false;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        pulled = true;
      },
      cancel() {
        cancelled = true;
      }
    });
    const res = new Response(stream, {
      headers: { "content-length": "100" }
    });
    expect(await readResponseBounded(res, 10)).toBe("too-large");
    expect(pulled).toBe(false);
    expect(cancelled).toBe(true);
  });

  it("rejects streamed payloads exceeding maxBytes and cancels the stream", async () => {
    let chunk = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunk += 1;
        controller.enqueue(new Uint8Array(6));
      },
      cancel() {
        cancelled = true;
      }
    });
    const res = new Response(stream);
    expect(await readResponseBounded(res, 10)).toBe("too-large");
    expect(chunk).toBe(2);
    expect(cancelled).toBe(true);
  });
});

describe("downloadMetaFile", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("cancels 3xx redirect bodies and enforces maxBytes on the final response", async () => {
    const redirectBodyCancel = vi.fn().mockResolvedValue(undefined);
    const redirectRes = {
      status: 302,
      ok: false,
      headers: new Headers({
        location: "https://lookaside.fbsbx.com/ig/file.bin"
      }),
      body: { cancel: redirectBodyCancel }
    } as unknown as Response;
    const finalRes = new Response(new Uint8Array(20));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(redirectRes).mockResolvedValueOnce(finalRes)
    );

    expect(
      await downloadMetaFile("https://scontent.xx.fbcdn.net/a.bin", 10)
    ).toBe("too-large");
    expect(redirectBodyCancel).toHaveBeenCalledTimes(1);
  });
});

describe("companyIdForInboxPath", () => {
  it("uses explicit companyId when it matches the path prefix", () => {
    expect(companyIdForInboxPath("co-1/inbox/c1/m1/a.pdf", "co-1")).toBe(
      "co-1"
    );
  });

  it("throws when explicit companyId does not match the path prefix", () => {
    expect(() =>
      companyIdForInboxPath("co-2/inbox/c1/m1/a.pdf", "co-1")
    ).toThrow(/outside company/);
  });

  it("infers companyId from the first path segment when omitted", () => {
    expect(companyIdForInboxPath("co-1/inbox/c1/m1/a.pdf")).toBe("co-1");
    expect(() => companyIdForInboxPath("noslash.pdf")).toThrow(
      /outside company/
    );
  });
});
