/**
 * How the port reads a search query (`SearchReader.query`), shared so every
 * adapter reads it the same way. Words are runs of ASCII letters, digits and
 * `_` holding at least one letter or digit, lowercased; each must start a word
 * of the document. A query with no words is matched as literal text.
 */

/** The query's words, lowercased, in order. */
export function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(" ")
    .filter((word) => /[a-z0-9]/.test(word));
}

/** The text a query with no words is matched by: the query trimmed, or null when blank. */
export function literalQuery(query: string): string | null {
  const text = query.trim();
  return text === "" ? null : text;
}
