// What a related card says, from the open card's side: a stored `blocks`
// reads "blocks" from its source and "blocked by" from its target, a stored
// `blocked_by` the other way round, and `relates_to` the same from both.
// A pure formatter, so its words are its whole output.

import { describe, expect, it } from "vitest";
import { relationEyebrow } from "../../web/src/card/relation-words.ts";

describe("relationEyebrow", () => {
  it.each([
    ["blocks", "outgoing", "blocks"],
    ["blocks", "incoming", "blocked by"],
    ["blocked_by", "outgoing", "blocked by"],
    ["blocked_by", "incoming", "blocks"],
    ["relates_to", "outgoing", "relates to"],
    ["relates_to", "incoming", "relates to"]
  ])("a stored %s, %s, says %s", (type, direction, words) => {
    expect(relationEyebrow({ type, direction })).toBe(words);
  });

  it("reads any direction that isn't incoming as this card's own, and an unknown type in plain words", () => {
    expect(relationEyebrow({ type: "blocks", direction: "" })).toBe("blocks");
    expect(relationEyebrow({ type: "blocked_by", direction: "sideways" })).toBe("blocked by");
    expect(relationEyebrow({ type: "duplicates_of", direction: "incoming" })).toBe("duplicates of");
  });
});
