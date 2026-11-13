// @vitest-environment jsdom
// The markdown renderer the card and artifact drawers show strangers' text
// with (ss-intake files tickets from outside): whatever it is given, the HTML
// it makes, parsed as a page parses it, holds no element or attribute the
// text brought, links can't run script and open in a new tab without the
// opener, and the fence rules ss-intake escapes for hold: a fence opens on a
// line starting ``` and closes only on a line that is ``` alone. Notes and
// Agent Instructions (renderPreservedText) are escaped text, and a card's
// Nebula link, which the drawer makes a link of, is only ever http(s).

import { describe, expect, it } from "vitest";
import { parseNebulaUrl } from "../../src/core/nebula-link.ts";
import { renderMarkdown, renderPreservedText } from "../../web/src/lib/format.ts";

/** The rendered HTML as a page would parse it. */
function parsed(markdown: string): HTMLElement {
  const holder = document.createElement("div");
  holder.innerHTML = renderMarkdown(markdown);
  return holder;
}

const RENDERER_TAGS = new Set(["P", "BR", "STRONG", "EM", "CODE", "PRE", "A", "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "HR", "INPUT"]);
const LINK_ATTRIBUTES = ["href", "rel", "target"];

/** Every element is one the renderer makes, and none carries an attribute it doesn't. */
function onlyTheRenderersOwn(root: HTMLElement): void {
  for (const element of root.querySelectorAll("*")) {
    expect(RENDERER_TAGS.has(element.tagName), `an element the text brought: <${element.tagName.toLowerCase()}>`).toBe(true);
    for (const attribute of element.attributes) {
      const allowed = element.tagName === "A" ? LINK_ATTRIBUTES : element.tagName === "INPUT" ? ["type", "disabled", "checked"] : ["class"];
      expect(allowed, `<${element.tagName.toLowerCase()} ${attribute.name}>`).toContain(attribute.name);
    }
  }
}

describe("the markdown renderer, given a stranger's text", () => {
  it.each([
    ["a script", "<script>alert(1)</script>"],
    ["an image that runs script", "<img src=x onerror=alert(1)>"],
    ["markup inside emphasis", "**<b onclick=alert(1)>bold</b>**"],
    ["markup inside inline code", "`<svg onload=alert(1)>`"],
    ["markup in a heading and a list", "# <iframe src=//e.example>\n- <a href=//e.example>x</a>"],
    ["markup in a quote", "> <style>body{display:none}</style>"],
    ["a quote breaking out of a link's address", '[x](https://example.com/"onmouseover="alert(1))'],
    ["a link label with markup", "[<img src=x onerror=alert(1)>](https://example.com)"]
  ])("keeps %s as text", (_what, markdown) => {
    const root = parsed(markdown);
    onlyTheRenderersOwn(root);
    expect(root.textContent.length, "the text itself shows").toBeGreaterThan(0);
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "vbscript:msgbox", "java\tscript:alert(1)", "file:///etc/passwd"])("never makes a link of %s", (address) => {
    const root = parsed(`[open me](${address})`);
    expect(root.querySelector("a"), address).toBeNull();
    expect(root.textContent).toContain("open me");
  });

  it.each([
    ["an http(s) address", "https://example.com/docs?a=1&b=2", "https://example.com/docs?a=1&b=2"],
    ["a relative address", "plans/pier-plan.md", "plans/pier-plan.md"],
    ["mail", "mailto:keeper@example.com", "mailto:keeper@example.com"]
  ])("links %s, in a new tab, without the opener", (_what, address, href) => {
    const link = parsed(`see [the plan](${address}) now`).querySelector("a");
    expect(link?.getAttribute("href")).toBe(href);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.textContent).toBe("the plan");
  });
});

describe("the fence rules ss-intake escapes for", () => {
  it("open on a line starting ``` and keep what follows as text, markup included", () => {
    const root = parsed("Intro\n```js\n<b>not bold</b> **nor this**\n```\nAfter");
    const code = root.querySelector("pre code");
    expect(code?.textContent).toBe("<b>not bold</b> **nor this**");
    expect(code?.querySelector("*")).toBeNull();
    expect(root.querySelector("p:last-child")?.textContent).toBe("After");
  });

  it("close only on a line that is ``` alone, so ``` with words after it stays inside", () => {
    const root = parsed("```\nfirst\n``` not a close\n<img src=x onerror=alert(1)>\n   ```   \nafter");
    expect(root.querySelectorAll("pre")).toHaveLength(1);
    expect(root.querySelector("pre code")?.textContent).toBe("first\n``` not a close\n<img src=x onerror=alert(1)>");
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("p")?.textContent).toBe("after");
  });

  it("run to the end when nothing closes them", () => {
    const root = parsed("```\n<script>x</script>\nstill code");
    expect(root.querySelector("pre code")?.textContent).toBe("<script>x</script>\nstill code");
    onlyTheRenderersOwn(root);
  });
});

describe("Notes and Agent Instructions, shown as text", () => {
  it("keep their lines and indentation and bring no element of their own", () => {
    const holder = document.createElement("div");
    holder.innerHTML = renderPreservedText("Rules:\n  1. <img src=x onerror=alert(1)>\n\n<script>x</script>");
    expect(holder.querySelector("img, script")).toBeNull();
    expect(holder.textContent).toContain("  1. <img src=x onerror=alert(1)>");
    expect(holder.textContent).toContain("<script>x</script>");
  });
});

describe("a card's Nebula link", () => {
  it.each(["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://nebula.example/p/x", "javascript://nebula.example/%0aalert(1)", "https://user:secret@nebula.example/p/x", "https://nebula.example/p/a b", `https://nebula.example/${"x".repeat(2100)}`])("is never kept as %s", (address) => {
    expect(parseNebulaUrl(address)).toBeNull();
  });

  it("is kept as a plain web link, and empty clears it", () => {
    expect(parseNebulaUrl(" https://nebula.example/p/garden/notes.md ")).toBe("https://nebula.example/p/garden/notes.md");
    expect(parseNebulaUrl("http://100.64.0.7:8080/app/p/x")).toBe("http://100.64.0.7:8080/app/p/x");
    expect(parseNebulaUrl("")).toBe("");
  });
});
