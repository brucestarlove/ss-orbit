// Copy link: a card's web address on the clipboard, for another app or a
// person to keep. It names the card's id, so it opens that card wherever it
// moves, or says it is gone.

import { copyText } from "../lib/copy.ts";
import { cardAddress } from "../lib/routes.ts";
import { toast } from "../ui/toast.ts";

export function copyCardLink(ticket: { id: string; number: number; board_slug: string }): void {
  copyText(cardAddress(ticket.board_slug, ticket.id)).then(
    () => toast.success(`Link to ${ticket.board_slug}#${ticket.number} copied`),
    () => toast.error("Couldn't copy the link")
  );
}
