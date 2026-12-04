// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  MAX_ATTEMPTS,
  notesToTranscribe,
  transcribeNotes,
  type VoiceNote
} from "./inbox-transcript-rules";

const NOTE: VoiceNote = {
  id: "a1",
  name: "audio.ogg",
  contentType: "audio/ogg; codecs=opus",
  size: 50_000,
  storagePath: "co/inbox/a1",
  transcript: null
};

function deps(answer: () => Promise<string>) {
  const attempts = new Map<string, number>();
  const saved: Record<string, string> = {};
  const types: string[] = [];
  return {
    saved,
    types,
    d: {
      async attempt(id: string) {
        const n = attempts.get(id) ?? 0;
        if (n >= MAX_ATTEMPTS || saved[id]) return 0;
        attempts.set(id, n + 1);
        return n + 1;
      },
      read: async () => new Uint8Array([1]),
      async transcribe(n: { mediaType: string }) {
        types.push(n.mediaType);
        return answer();
      },
      async save(id: string, text: string) {
        saved[id] = text;
      }
    }
  };
}

describe("voice notes", () => {
  it("are transcribed and stored", async () => {
    const f = deps(async () => " Necesito cotizar 3 persianas ");
    expect(await transcribeNotes([NOTE], f.d)).toEqual({ done: 1 });
    expect(f.saved).toEqual({ a1: "Necesito cotizar 3 persianas" });
    expect(f.types).toEqual(["audio/ogg"]);
  });
  it("retry once when the model fails, then are left alone", async () => {
    const f = deps(async () => {
      throw new Error("timeout");
    });
    await expect(transcribeNotes([NOTE], f.d)).rejects.toThrow("timeout");
    expect(await transcribeNotes([NOTE], f.d)).toEqual({ done: 0 });
    expect(await transcribeNotes([NOTE], f.d)).toEqual({ done: 0 });
    expect(f.types).toHaveLength(MAX_ATTEMPTS);
  });
  it("only stored audio without text is read", () => {
    expect(
      notesToTranscribe([
        { ...NOTE, transcript: "ya" },
        { ...NOTE, id: "a2", storagePath: null },
        { ...NOTE, id: "a3", contentType: "image/jpeg" },
        { ...NOTE, id: "a4" }
      ]).map((n) => n.id)
    ).toEqual(["a4"]);
  });
});
