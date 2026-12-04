// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { TEMP_STAGING_BUCKET } from "@carbon/files";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { path } from "~/utils/path";
import { uploadToSignedUrlWithProgress } from "~/utils/signed-upload";
import { needsStaging, type StagedFile } from "../../inbox.utils";

type Upload = { isUploading: boolean; progress: number; error: string | null };

/**
 * Large files (over 4 MB together) cannot travel in the form body, so each goes
 * straight to the staging bucket through a signed URL the conversation's upload
 * route mints. `stage` resolves with the staged files, or null with `error` set
 * (the files stay with the caller so it can try again).
 */
export function useStagedUploads(conversationId: string) {
  const { t } = useLingui();
  const [state, setState] = useState<Upload>({
    isUploading: false,
    progress: 0,
    error: null
  });

  async function stage(files: File[]): Promise<StagedFile[] | null> {
    const total = files.reduce((sum, f) => sum + f.size, 0);
    const loaded = files.map(() => 0);
    const staged: StagedFile[] = [];
    setState({ isUploading: true, progress: 0, error: null });
    try {
      for (const [index, file] of files.entries()) {
        const form = new FormData();
        form.set("name", file.name);
        form.set("size", String(file.size));
        const response = await fetch(
          path.to.inboxConversationUpload(conversationId),
          {
            method: "POST",
            body: form
          }
        );
        const signed = (await response.json().catch(() => null)) as {
          path?: string;
          token?: string;
          message?: string;
        } | null;
        if (!response.ok || !signed?.path || !signed.token) {
          throw new Error(signed?.message ?? t`Could not prepare the upload`);
        }
        await uploadToSignedUrlWithProgress({
          bucket: TEMP_STAGING_BUCKET,
          path: signed.path,
          token: signed.token,
          file,
          onProgress: (uploaded) => {
            loaded[index] = uploaded;
            const done = loaded.reduce((sum, n) => sum + n, 0);
            setState({
              isUploading: true,
              progress: total > 0 ? Math.min(1, done / total) : 0,
              error: null
            });
          }
        });
        loaded[index] = file.size;
        staged.push({
          path: signed.path,
          name: file.name,
          contentType: file.type || null
        });
      }
      setState({ isUploading: false, progress: 1, error: null });
      return staged;
    } catch (error) {
      const reason = (error as Error).message || t`Network error`;
      setState({
        isUploading: false,
        progress: 0,
        error: t`Could not upload the files: ${reason}`
      });
      return null;
    }
  }

  /** Puts the files in the form: small ones as parts, large ones staged. False means the upload failed. */
  async function attach(form: FormData, files: File[]): Promise<boolean> {
    if (!needsStaging(files.map((f) => f.size))) {
      for (const file of files) form.append("files", file);
      return true;
    }
    const staged = await stage(files);
    if (!staged) return false;
    form.set("stagedFiles", JSON.stringify(staged));
    return true;
  }

  return { ...state, attach };
}
