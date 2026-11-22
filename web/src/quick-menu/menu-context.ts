// Quick menu: what its parts read while it's drawn. The card puts its state,
// what it shows, its actions and its gestures here, and the rows, sections
// and layouts take what they need; nothing outside the menu provides it.

import { createContext, useContext } from "react";
import type { QuickMenuAdapter } from "./model.ts";
import type { MenuState, MenuView } from "./state.ts";
import type { MenuActions } from "./useMenuActions.ts";
import type { SectionDrag } from "./useSectionDrag.ts";
import type { SwipeDismiss } from "./useSwipeDismiss.ts";

export interface Menu {
  s: MenuState;
  view: MenuView;
  adapter: QuickMenuAdapter;
  /** The app says the menu is open (it stays drawn, hidden, while it fades). */
  open: boolean;
  /** The dialog's id: headings, tabs and the panel take theirs from it. */
  cardId: string;
  actions: MenuActions;
  swipe: SwipeDismiss;
  drag: SectionDrag;
  close: (options?: { returnFocus?: boolean }) => void;
}

export const MenuContext = createContext<Menu | null>(null);

export function useMenu(): Menu {
  const menu = useContext(MenuContext);
  if (!menu) throw new Error("A quick menu part is drawn outside QuickMenuCard.");
  return menu;
}
