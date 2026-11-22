/**
 * A card's two links to markdown, its plan (`plan_artifact_path`) and its
 * work summary (`implementation_artifact_path`), as they are stored. A link is
 * relative to the board's artifacts (`tickets/<card id>/plan.md`), which is
 * how Orbit reads it back on any machine, and how no answer an agent reads
 * ever carries the folders of the machine Orbit runs on.
 */

import type { Ctx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import type { Id } from "./model.ts";
import { textOr } from "./text.ts";

/** Where a board's markdown lives in its blob store. */
export const ARTIFACTS = "artifacts/";

const FULL_PATH = /^([a-z]:)?[\\/]/i;

/**
 * A link as a person or an agent gives it. A full path into the board's
 * artifacts becomes relative to them; a full path anywhere else in Orbit's
 * data folder names none of the card's files, so it is refused. Any other
 * text is kept as given.
 */
export function cardLinkFromInput(c: Ctx, boardId: Id, value: unknown): string {
  const text = textOr(value);
  if (!FULL_PATH.test(text)) return text;
  const path = text.replace(/\\/g, "/");
  const root = c.blobs.location?.(boardId, ARTIFACTS.slice(0, -1));
  if (root && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  const data = c.deployment.data_dir;
  if (data && (path === data || path.startsWith(`${data}/`))) throw new OrbitError("artifact_path_outside_allowed_roots");
  return text;
}

/**
 * The name of a card's own file inside its folder (`tickets/<card id>/plan.md`
 * gives `plan.md`), which a move copies to the card's folder on its new
 * board; null for any other link (a web address, someone else's file), which
 * stays as it is written.
 */
export function ownArtifactName(link: string, cardId: Id): string | null {
  const prefix = `tickets/${cardId}/`;
  if (!link.startsWith(prefix)) return null;
  const rest = link.slice(prefix.length);
  return rest && !rest.split("/").some((segment) => segment === ".." || segment === "." || segment === "") ? rest : null;
}

/**
 * A link from an export or an older Orbit's data, which was made on another
 * machine or in another folder: a full path into a board's artifacts keeps
 * its part inside them; any other full path names a file this Orbit can't
 * reach, so it is left out (null, for the caller to count).
 */
export function cardLinkFromElsewhere(value: unknown): string | null {
  const text = textOr(value);
  if (!FULL_PATH.test(text)) return text;
  const inside = /\/artifacts\/(.+)$/.exec(text.replace(/\\/g, "/"));
  return inside?.[1] && !inside[1].split("/").some((segment) => segment === ".." || segment === "." || segment === "") ? inside[1] : null;
}
