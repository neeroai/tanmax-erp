// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Matches the two legacy writers: Meta's exact sanitized filename and Bird's
// numeric media index followed by the same sanitized filename.
export function isWhatsappAttachmentBlobPath(
  raw: string,
  account: string,
  message: string,
  filename: string
): boolean {
  if (
    !/^[A-Za-z0-9_.-]{1,200}$/.test(account) ||
    account === "." ||
    account === ".." ||
    !message ||
    !filename ||
    /[%\\\s]/.test(raw)
  )
    return false;
  const safe = (value: string) =>
    value.replace(/[^\w.-]+/g, "_").slice(0, 120) || "adjunto";
  const messageSegment = safe(message),
    fileSegment = safe(filename);
  if (
    [messageSegment, fileSegment].some((part) => part === "." || part === "..")
  )
    return false;
  try {
    const rawPath = /^https:\/\/[^/?#]+(\/[^?#]*)?(?:[?#]|$)/i.exec(raw)?.[1];
    if (
      !rawPath ||
      rawPath.split("/").some((part) => part === "." || part === "..")
    )
      return false;
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return false;
    const prefix = `/inbox/whatsapp/${account}/${messageSegment}/`;
    if (!url.pathname.startsWith(prefix)) return false;
    const name = url.pathname.slice(prefix.length);
    return message.startsWith("bird-")
      ? /^(0|[1-9]\d*)-/.test(name) &&
          name.slice(name.indexOf("-") + 1) === fileSegment
      : name === fileSegment;
  } catch {
    return false;
  }
}
