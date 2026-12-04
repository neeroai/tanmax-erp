// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Which voice notes become text and how often each is tried. Pure: the store and
// the model come in as arguments. Each note takes one attempt before the paid call.

import { getLogger } from "@carbon/logger";

const log = getLogger("jobs", "inbox-transcripts");

export const MAX_ATTEMPTS = 2;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_PER_MESSAGE = 3;

export type VoiceNote = {
  id: string;
  name: string;
  contentType: string | null;
  size: number | null;
  storagePath: string | null;
  transcript: string | null;
};

export function notesToTranscribe(notes: VoiceNote[]): VoiceNote[] {
  return notes
    .filter((n) => !!n.storagePath && !n.transcript)
    .filter(
      (n) => /^audio\//i.test(n.contentType ?? "") && (n.size ?? 0) <= MAX_BYTES
    )
    .slice(0, MAX_PER_MESSAGE);
}

export type TranscriptDeps = {
  /** The attempt's number, 0 = do not call. */
  attempt(id: string): Promise<number>;
  read(path: string): Promise<Uint8Array>;
  transcribe(n: {
    name: string;
    mediaType: string;
    bytes: Uint8Array;
  }): Promise<string>;
  save(id: string, text: string): Promise<void>;
};

/** Throws when a note failed with an attempt left, so the job retries; a spent note is left as it was. */
export async function transcribeNotes(
  notes: VoiceNote[],
  deps: TranscriptDeps
): Promise<{ done: number }> {
  let done = 0;
  let pending: unknown = null;
  for (const n of notesToTranscribe(notes)) {
    const attempt = await deps.attempt(n.id);
    if (attempt <= 0) continue;
    try {
      const text = (
        await deps.transcribe({
          name: n.name,
          mediaType: (n.contentType as string).split(";")[0] as string,
          bytes: await deps.read(n.storagePath as string)
        })
      ).trim();
      if (text) {
        await deps.save(n.id, text);
        done += 1;
      }
    } catch (error) {
      log.warning("Voice note not transcribed", { id: n.id, attempt, error });
      if (attempt < MAX_ATTEMPTS) pending = error;
    }
  }
  if (pending) throw pending;
  return { done };
}
