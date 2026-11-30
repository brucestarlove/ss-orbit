// The words on a related card, from the open card's side.

/** What a link on this board says: this card blocks the other, is blocked by it, or relates to it. A stored `blocked_by` reads the other way round from a stored `blocks`. */
export function relationEyebrow(relation: { type: string; direction: string }): string {
  if (relation.type === "relates_to") return "relates to";
  const outgoing = relation.direction !== "incoming";
  if (relation.type === "blocks") return outgoing ? "blocks" : "blocked by";
  if (relation.type === "blocked_by") return outgoing ? "blocked by" : "blocks";
  return relation.type.replace(/_/g, " ");
}
