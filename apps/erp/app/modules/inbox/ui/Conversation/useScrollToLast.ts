// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useEffect, useRef } from "react";

const NEAR_BOTTOM_PX = 80;
const INTERACTION = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** The closest ancestor that scrolls, or the page itself. */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return document.scrollingElement as HTMLElement | null;
}

/**
 * Lands a conversation on its last entry. Attach the returned ref to the
 * thread's wrapper: on opening, its scroll parent goes to the bottom and stays
 * there while images and frames change the height, until the person's first
 * wheel, touch, key or pointer press inside it. Later, a new last entry
 * (`lastKey` changes) scrolls too only if the person was within 80 px of the
 * bottom.
 */
export function useScrollToLast(conversationId: string, lastKey?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const seen = useRef<{ conversationId: string; lastKey?: string } | null>(
    null
  );

  useEffect(() => {
    const el = ref.current;
    const parent = el ? scrollParentOf(el) : null;
    if (!el || !parent) return;
    const isPage = parent === document.scrollingElement;
    const target: HTMLElement | Document = isPage ? document : parent;
    let stopped = false;
    const toBottom = () => {
      if (!stopped) parent.scrollTop = parent.scrollHeight;
    };
    const onScroll = () => {
      nearBottom.current =
        parent.scrollHeight - parent.scrollTop - parent.clientHeight <=
        NEAR_BOTTOM_PX;
    };
    const observer = new ResizeObserver(toBottom);
    const stop = () => {
      stopped = true;
      observer.disconnect();
    };
    toBottom();
    nearBottom.current = true;
    observer.observe(el);
    target.addEventListener("scroll", onScroll, { passive: true });
    for (const type of INTERACTION) {
      target.addEventListener(type, stop, { passive: true });
    }
    return () => {
      stop();
      target.removeEventListener("scroll", onScroll);
      for (const type of INTERACTION) target.removeEventListener(type, stop);
    };
  }, [conversationId]);

  useEffect(() => {
    const before = seen.current;
    seen.current = { conversationId, lastKey };
    if (!before || before.conversationId !== conversationId) return;
    if (before.lastKey === lastKey || !nearBottom.current) return;
    const el = ref.current;
    const parent = el ? scrollParentOf(el) : null;
    if (parent) parent.scrollTop = parent.scrollHeight;
  }, [conversationId, lastKey]);

  return ref;
}
