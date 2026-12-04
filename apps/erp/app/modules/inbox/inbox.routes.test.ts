// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import path from "node:path";
import { flatRoutes } from "remix-flat-routes";
import { describe, expect, it } from "vitest";

/** File of each inbox route -> file of the route whose outlet shows it. */
function inboxParents(): Map<string, string | undefined> {
  const parents = new Map<string, string | undefined>();
  const stack: string[] = [];
  flatRoutes(
    "routes",
    (define) => {
      define((_routePath: string | undefined, file: string, rest: unknown) => {
        parents.set(file, stack.at(-1));
        if (typeof rest === "function") {
          stack.push(file);
          rest();
          stack.pop();
        }
      });
      return {};
    },
    { appDir: path.resolve(import.meta.dirname, "../..") }
  );
  return parents;
}

const inbox = (file: string) => `routes/x+/inbox+/${file}.tsx`;

describe("inbox route tree", () => {
  const parents = inboxParents();

  it.each([
    "history",
    "response-times",
    "ai-accuracy",
    "assignment-rules",
    "direction",
    "signature",
    "settings"
  ])("%s is a page of its own, not a pane of the list", (page) => {
    expect(parents.get(inbox(page))).toBe(inbox("_layout"));
  });

  it("the list shows the conversation and the new ticket", () => {
    const list = parents.get(inbox("_list.$conversationId"));
    expect(list).toBeDefined();
    expect(parents.get(inbox("_list.new"))).toBe(list);
    expect(parents.get(list!)).toBe(inbox("_layout"));
  });
});
