// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";
import { stripActiveHtml } from "~/modules/inbox/inbox.utils";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The body of one message as a document of its own, for a sandboxed iframe.
 * Nothing in it can run or load: the policy allows no script, no font or
 * frame, and no form posts; only styles written in the mail and images
 * embedded in it as data. Remote images load only with `?images=1`, and then
 * only over https. The HTML is also stripped of active tags first; the policy
 * and the sandbox do not depend on that.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "View" });
  const { conversationId, messageId } = params;
  if (!conversationId || !messageId) {
    throw new Response("The message could not be found.", { status: 404 });
  }
  const result = await api.inbox.getConversationMessageHtml({
    conversationId,
    messageId
  });
  if (result.error) {
    throw new Response("The message could not be found.", { status: 404 });
  }
  const { html, text } = result.data;
  const remoteImages = new URL(request.url).searchParams.get("images") === "1";
  const body =
    (html ? stripActiveHtml(html) : null) ??
    `<pre style="white-space:pre-wrap;font:inherit">${escapeHtml(text ?? "")}</pre>`;
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;padding:12px;font:14px/1.5 system-ui,sans-serif;color:#18181b;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style></head><body>${body}</body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; img-src ${remoteImages ? "data: https:" : "data:"}; style-src 'unsafe-inline'; font-src data:; base-uri 'self'; form-action 'none'; frame-ancestors 'self'; sandbox allow-popups allow-popups-to-escape-sandbox`,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store"
      }
    }
  );
}
