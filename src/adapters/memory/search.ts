/**
 * Search in memory: the reference for what `SearchReader.query` must match.
 * A real adapter ranks; this one only filters, and lists hits by card number.
 */

import { literalQuery, queryWords } from "../../store/search-words.ts";
import type { SearchDocument } from "../../store/types.ts";

/**
 * A document's words: runs of letters, digits and `_`, lowercased, accents
 * folded (as SQLite's unicode61 tokenizer with `_` as a token character).
 */
function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean);
}

const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

export function matches(document: SearchDocument, query: string): boolean {
  const wanted = queryWords(query);
  if (wanted.length === 0) {
    const text = literalQuery(query);
    if (text === null) return false;
    const literal = asciiLower(text);
    return [document.title, document.description, document.details, document.comments].some((field) => asciiLower(field).includes(literal));
  }
  const have = words([document.title, document.description, document.type, document.details, document.comments].join("\n"));
  return wanted.every((word) => have.some((token) => token.startsWith(word)));
}
