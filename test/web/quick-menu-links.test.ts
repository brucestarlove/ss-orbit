// A Related Link as the editor keeps it, and the mark it wears (web/src/quick-menu/links.ts):
// what is accepted and stored, what is refused and which field says so, the
// 60-character name and 2,000-character address, the empty name becoming the
// host. The refusal's words are not checked, only its field.

import { describe, expect, it } from "vitest";
import { cleanLink, markOf, MAX_NAME, MAX_URL } from "../../web/src/quick-menu/links.ts";

const accepted = (name: string, url: string): { name: string; url: string } => {
  const result = cleanLink({ name, url });
  if (!result.ok) throw new Error(`refused ${JSON.stringify(url)} on ${result.field}`);
  return { name: result.name, url: result.url };
};
const refusedOn = (name: string, url: string): string => {
  const result = cleanLink({ name, url });
  if (result.ok) throw new Error(`accepted ${JSON.stringify(url)} as ${result.url}`);
  return result.field;
};

describe("cleanLink: addresses that are accepted", () => {
  it.each([
    ["a bare host gets https", "example.com", "https://example.com"],
    ["an https address stays as typed", "https://example.com/a/b?q=1#top", "https://example.com/a/b?q=1#top"],
    ["an http address stays http", "http://example.com/x", "http://example.com/x"],
    ["the address is trimmed", "   example.com/docs \n", "https://example.com/docs"],
    ["a scheme-less // address gets https", "//example.com/p", "https://example.com/p"],
    ["a host and a port is a host, not a scheme", "localhost:8080/board", "https://localhost:8080/board"],
    ["a scheme in capitals is a scheme", "HTTPS://Example.com/Path", "HTTPS://Example.com/Path"],
    ["a space inside is rewritten as the browser would", "example.com/a b", "https://example.com/a%20b"]
  ])("%s", (_why, typed, stored) => {
    expect(accepted("Docs", typed).url).toBe(stored);
  });

  it("whatever is accepted opens as http or https, however the address begins", () => {
    for (const typed of ["javascript:0/alert(1)", "javascript:1", "x:80", "//javascript:alert(1)", "https://example.com/javascript:alert(1)"]) {
      const result = cleanLink({ name: "n", url: typed });
      if (result.ok) expect(result.url, typed).toMatch(/^https?:\/\//i);
    }
  });
});

describe("cleanLink: a scheme without its slashes", () => {
  // A browser reads "https:example.com" against the page's own address when the page has the same
  // scheme, so stored as typed the link would open a path on Orbit's own site.
  it("is stored in a form that opens the site typed, from a page of either scheme", () => {
    for (const typed of ["https:example.com", "http:/example.com"]) {
      const stored = accepted("n", typed).url;
      for (const page of ["https://orbit.test/a/b", "http://orbit.test/a/b"]) expect(new URL(stored, page).hostname, `${typed} from ${page}`).toBe("example.com");
    }
  });
});

describe("cleanLink: addresses that are refused", () => {
  it.each([
    ["javascript:alert(1)"],
    ["JavaScript:alert(1)"],
    ["data:text/html,hello"],
    ["file:///etc/passwd"],
    ["ftp://example.com/x"],
    ["mailto:someone@example.com"],
    ["vbscript:msgbox(1)"],
    ["blob:https://example.com/id"],
    ["localhost:abc"]
  ])("%s is refused, and on the address", (typed) => {
    expect(refusedOn("Name", typed)).toBe("url");
  });

  it.each([[""], ["    "], ["https://"], ["not a url"], ["http://[::1"], ["https://exa mple.com"]])("%j is no address, and the address says so", (typed) => {
    expect(refusedOn("Name", typed)).toBe("url");
  });
});

describe("cleanLink: the name", () => {
  it("is trimmed, with runs of spaces and control characters made one space", () => {
    expect(accepted("  My \n\t docs   board ", "example.com").name).toBe("My docs board");
    expect(accepted("a\u0001b\u007f\u0000c", "example.com").name, "control characters that aren't spaces").toBe("a b c");
  });

  it("an empty name, or one of only spaces or control characters, becomes the address's host", () => {
    for (const name of ["", "   ", "\n\t"]) expect(accepted(name, "https://Docs.Example.com/a/b").name).toBe("docs.example.com");
  });

  it("a host longer than the name allows is cut to it", () => {
    const host = `${"a".repeat(70)}.example`;
    const name = accepted("", `https://${host}/x`).name;
    expect(name).toBe(host.slice(0, MAX_NAME));
    expect(name).toHaveLength(MAX_NAME);
  });

  it("60 characters are kept and 61 are refused, on the name", () => {
    expect(accepted("n".repeat(MAX_NAME), "example.com").name).toHaveLength(MAX_NAME);
    expect(refusedOn("n".repeat(MAX_NAME + 1), "example.com")).toBe("name");
  });

  it("is counted after it is tidied, not as typed", () => {
    expect(accepted(`  ${"n".repeat(MAX_NAME)}  `, "example.com").name).toHaveLength(MAX_NAME);
    expect(accepted(`${"n".repeat(30)}\n\n\n${"m".repeat(29)}`, "example.com").name).toHaveLength(60);
  });

  it("when the name and the address are both wrong, the name is the one named", () => {
    expect(refusedOn("n".repeat(MAX_NAME + 1), "javascript:alert(1)")).toBe("name");
  });
});

describe("cleanLink: the address's length", () => {
  const at = (length: number): string => `https://example.com/${"a".repeat(length - "https://example.com/".length)}`;

  it("2,000 characters are kept whole and 2,001 are refused, on the address", () => {
    const longest = at(MAX_URL);
    expect(longest).toHaveLength(MAX_URL);
    expect(accepted("Long", longest).url).toBe(longest);
    expect(refusedOn("Long", at(MAX_URL + 1))).toBe("url");
  });

  it("is counted as typed, before https is added", () => {
    const bare = `example.com/${"a".repeat(MAX_URL - "example.com/".length)}`;
    expect(bare).toHaveLength(MAX_URL);
    expect(accepted("Long", bare).url).toBe(`https://${bare}`);
  });
});

describe("markOf", () => {
  const NEBULA = "https://nebula.starscape.test";

  it("Nebula's address, its subdomains and its capitals wear Nebula's glyph", () => {
    for (const url of [`${NEBULA}/boards/1`, "https://nebula.starscape.test", "https://APP.Nebula.Starscape.test/x", "http://nebula.starscape.test:8080/"]) {
      expect(markOf(url, NEBULA), url).toEqual({ kind: "nebula" });
    }
  });

  it("any other address is a planet coloured from its host, in lower case", () => {
    expect(markOf("https://Example.COM/path", NEBULA)).toEqual({ kind: "planet", host: "example.com" });
    expect(markOf("https://github.com/starlove", NEBULA)).toEqual({ kind: "planet", host: "github.com" });
    expect(markOf("custom://Example.COM/x", NEBULA), "a scheme whose host the URL parser leaves in its case").toEqual({ kind: "planet", host: "example.com" });
    expect(markOf("custom://Nebula.Starscape.Test/x", NEBULA)).toEqual({ kind: "nebula" });
  });

  it("a lookalike host is a planet, not Nebula", () => {
    for (const url of ["https://nebula.starscape.test.evil.example/", "https://evilnebula.starscape.test/", "https://starscape.test/", "https://evil.example/nebula.starscape.test", "https://nebula-starscape.test/"]) {
      expect(markOf(url, NEBULA).kind, url).toBe("planet");
    }
  });

  it("an address that can't be read is a planet carrying the text, and with no Nebula address nothing wears the glyph", () => {
    expect(markOf("not a url", NEBULA)).toEqual({ kind: "planet", host: "not a url" });
    expect(markOf("https://nebula.starscape.test/", "")).toEqual({ kind: "planet", host: "nebula.starscape.test" });
    expect(markOf("https://nebula.starscape.test/", "not a url").kind).toBe("planet");
  });
});
