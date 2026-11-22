// A card that moved to another board: its old address (`#/b/home/t/<id>`)
// opens the card where it is now, and says once where it came from.

import type { OrbitApp } from "../orbit/app.ts";
import { toast } from "../ui/toast.ts";

export async function followMovedCard(app: OrbitApp, now: { id: string; number: number; board_id: string; board_slug: string }, from: { board_slug: string; number: number }): Promise<void> {
  toast.info(`${from.board_slug}#${from.number} moved here: it is ${now.board_slug}#${now.number} now`);
  await app.navigate({ boardId: now.board_id, boardSlug: now.board_slug, view: "ticket", ticketId: now.id }, { replace: true });
}
