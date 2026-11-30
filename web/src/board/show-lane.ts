// On a phone the board rests on one lane at a time (the stylesheet's scroll
// snap). A scroll Orbit starts itself, to a card's lane after the card opens
// or moves, goes through here so it lands on a lane the way a swipe does. It
// glides, or jumps under reduced motion, because the stylesheet sets
// scroll-behavior on the board and that setting is the one place the motion
// preference is read. Where the board doesn't snap (a tablet, a desktop) the
// board stays where the person left it.

/** True where the board snaps to lanes. */
export const snaps = (board: HTMLElement): boolean => getComputedStyle(board).scrollSnapType !== "none";

export function showLane(stateId: string): void {
  const board = document.getElementById("kanban");
  const lane = board?.querySelector<HTMLElement>(`[data-state-id="${stateId}"]`);
  if (board && lane && snaps(board)) board.scrollTo(lane.offsetLeft - (board.clientWidth - lane.offsetWidth) / 2, 0);
}
