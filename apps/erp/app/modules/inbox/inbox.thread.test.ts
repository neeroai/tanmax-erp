// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  estimateMailHeight,
  hasRemoteImages,
  splitQuoted,
  stripActiveHtml,
  windowTimeline
} from "./inbox.utils";

describe("hasRemoteImages", () => {
  it("sees an https or http image, quoted or not, in any case", () => {
    expect(hasRemoteImages('<img src="https://x.test/a.png">')).toBe(true);
    expect(hasRemoteImages("<IMG SRC='http://x.test/a.png'>")).toBe(true);
    expect(hasRemoteImages("<img alt=a src=https://x.test/a.png>")).toBe(true);
    expect(hasRemoteImages('<img src="//x.test/a.png">')).toBe(true);
  });
  it("sees a remote background in a style", () => {
    expect(
      hasRemoteImages('<td style="background:url(https://x.test/a.png)">')
    ).toBe(true);
  });
  it("ignores embedded and absent images", () => {
    expect(hasRemoteImages('<img src="data:image/png;base64,AAAA">')).toBe(
      false
    );
    expect(hasRemoteImages('<a href="https://x.test">link</a>')).toBe(false);
    expect(hasRemoteImages("<p>hello</p>")).toBe(false);
    expect(hasRemoteImages(null)).toBe(false);
  });
});

describe("stripActiveHtml", () => {
  it("removes a script with its content, in any case", () => {
    expect(stripActiveHtml("<p>a</p><SCRIPT>alert(1)</SCRIPT><p>b</p>")).toBe(
      "<p>a</p><p>b</p>"
    );
    expect(stripActiveHtml('<script src="x.js"></script>ok')).toBe("ok");
  });
  it("removes an unclosed script to the end", () => {
    expect(stripActiveHtml("<p>a</p><script>alert(1)")).toBe("<p>a</p>");
  });
  it("removes the tags meta, base, iframe, object, embed and link", () => {
    const html =
      '<meta http-equiv="refresh" content="0;url=x"><base href="https://x.test/"><iframe src="x"></iframe><object data="x"></object><embed src="x"><LINK rel="stylesheet" href="x">text';
    expect(stripActiveHtml(html)).toBe("text");
  });
  it("removes a form tag and keeps its text", () => {
    expect(
      stripActiveHtml('<form action="https://x.test"><b>Pay</b></form>')
    ).toBe("<b>Pay</b>");
  });
  it("removes on* attributes, quoted or not, keeping the others", () => {
    expect(
      stripActiveHtml('<img src="a.png" onerror="alert(1)" alt="x">')
    ).toBe('<img src="a.png" alt="x">');
    expect(stripActiveHtml("<a href=x ONCLICK=go() title=t>l</a>")).toBe(
      "<a href=x title=t>l</a>"
    );
    expect(stripActiveHtml("<img/onerror=alert(1) src=a>")).not.toMatch(
      /onerror/i
    );
  });
  it("is not fooled by a > inside an attribute value", () => {
    expect(stripActiveHtml('<p title="a>b" onclick="x()">t</p>')).toBe(
      '<p title="a>b">t</p>'
    );
  });
  it("removes an unclosed tag at the end", () => {
    expect(stripActiveHtml("ok<iframe src=x")).toBe("ok");
  });
  it("does not rebuild a tag from the pieces it removes", () => {
    expect(
      stripActiveHtml(
        "<scr<script>x</script>ipt>alert(1)</scr<script>x</script>ipt>"
      )
    ).not.toMatch(/<script/i);
  });
  it("leaves ordinary mail alone", () => {
    const html =
      '<div style="color:red"><p>Hello <a href="https://x.test">you</a></p><img src="cid:a"></div>';
    expect(stripActiveHtml(html)).toBe(html);
  });
});

describe("estimateMailHeight", () => {
  it("is never below 160 nor above 960", () => {
    expect(estimateMailHeight("")).toBe(160);
    expect(estimateMailHeight(null)).toBe(160);
    expect(estimateMailHeight("x\n".repeat(5000))).toBe(960);
  });
  it("grows with the text", () => {
    const short = estimateMailHeight("line\n".repeat(10));
    const long = estimateMailHeight("line\n".repeat(20));
    expect(long).toBeGreaterThan(short);
    expect(short).toBeGreaterThan(160);
  });
  it("counts a long line as several", () => {
    expect(estimateMailHeight("x".repeat(900))).toBeGreaterThan(
      estimateMailHeight("x".repeat(90))
    );
  });
});

describe("splitQuoted", () => {
  it("returns everything as body when nothing is quoted", () => {
    expect(splitQuoted("Hello\nBye")).toEqual({
      body: "Hello\nBye",
      quoted: ""
    });
  });
  it("cuts from an «On ... wrote:» line", () => {
    expect(
      splitQuoted(
        "Thanks!\n\nOn Mon, 1 Dec 2026, Ana <a@x.test> wrote:\n> hi\n> there"
      )
    ).toEqual({
      body: "Thanks!",
      quoted: "On Mon, 1 Dec 2026, Ana <a@x.test> wrote:\n> hi\n> there"
    });
  });
  it("cuts from «El ... escribió:»", () => {
    const r = splitQuoted("Gracias\nEl lun, 1 dic 2026, Ana escribió:\n> hola");
    expect(r.body).toBe("Gracias");
    expect(r.quoted.startsWith("El lun")).toBe(true);
  });
  it("cuts from an original message line", () => {
    const r = splitQuoted("Ok\n-----Original Message-----\nFrom: a\nold");
    expect(r.body).toBe("Ok");
    expect(r.quoted.startsWith("-----Original Message-----")).toBe(true);
  });
  it("cuts from «De: ... Enviado:»", () => {
    const r = splitQuoted("Listo\n\nDe: Ana\nEnviado: lunes\nPara: yo\nhola");
    expect(r.body).toBe("Listo");
    expect(r.quoted.startsWith("De: Ana")).toBe(true);
  });
  it("cuts a trailing block of > lines", () => {
    const r = splitQuoted("Yes\n> old 1\n> old 2");
    expect(r).toEqual({ body: "Yes", quoted: "> old 1\n> old 2" });
  });
  it("keeps a reply written between quoted lines", () => {
    const text = "> question\nanswer\n> other\nmore";
    expect(splitQuoted(text)).toEqual({ body: text, quoted: "" });
  });
  it("keeps everything in the body when the body would be empty", () => {
    const text = "> only a quote\n> more";
    expect(splitQuoted(text)).toEqual({ body: text, quoted: "" });
    expect(splitQuoted("")).toEqual({ body: "", quoted: "" });
  });
});

describe("windowTimeline", () => {
  const entry = (kind: "message" | "note" | "event", id: string) => ({
    kind,
    id
  });
  const line = [
    entry("event", "e0"),
    entry("message", "m1"),
    entry("note", "n1"),
    entry("message", "m2"),
    entry("event", "e1"),
    entry("message", "m3"),
    entry("note", "n2")
  ];
  it("shows everything when the messages fit", () => {
    expect(windowTimeline(line, 3)).toEqual({ entries: line, hidden: 0 });
    expect(windowTimeline(line, 30)).toEqual({ entries: line, hidden: 0 });
  });
  it("starts at the first shown message and counts the hidden ones", () => {
    const r = windowTimeline(line, 2);
    expect(r.hidden).toBe(1);
    expect(r.entries.map((e) => e.id)).toEqual(["m2", "e1", "m3", "n2"]);
  });
  it("shows the last message alone with what follows it", () => {
    const r = windowTimeline(line, 1);
    expect(r.hidden).toBe(2);
    expect(r.entries.map((e) => e.id)).toEqual(["m3", "n2"]);
  });
  it("handles an empty thread and a thread without messages", () => {
    expect(windowTimeline([], 30)).toEqual({ entries: [], hidden: 0 });
    const notes = [entry("note", "n1")];
    expect(windowTimeline(notes, 30)).toEqual({ entries: notes, hidden: 0 });
  });
});
