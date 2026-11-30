// OrbitApp: the web app's one controller. It holds the client and the two
// stores, follows the address (hash routes), reads the board, and keeps it
// live from the client's changes(): each change marks cards unread, says what
// happened in a toast, and reads the board again (300 ms after the last
// change, so a burst is one read). A tab hidden for a while lets its stream
// go, so a server keeps nothing open for a tab nobody is looking at; shown
// again, it reads the board and hears what it missed. In another page's frame
// (the Suite's shell), the frame's code loads on demand and talks to that page
// (web/src/frame/bridge.ts), and the page's word on whether it shows Orbit
// counts as the tab's; outside a frame that code does nothing.

import type { OrbitClient, Hint } from "../../../src/client/types.ts";
import type { Bootstrap } from "../../../src/core/bootstrap.ts";
import type { BoardChange } from "../../../src/core/model.ts";
import type { StoreApi } from "zustand/vanilla";
import { edition, features } from "../config.ts";
import { buildHash, EMPTY_ROUTE, normalizeSettingsTab, parseHash } from "../lib/routes.ts";
import type { Route, SettingsTab } from "../lib/routes.ts";
import { bumpUnread, clearUnread, markRead, seedReadIfNeeded } from "../lib/unread.ts";
import { sessionEnded } from "../frame/session.ts";
import { tabId } from "../lib/tab.ts";
import { errorMessage, toast } from "../ui/toast.ts";
import { createBoardStore, createUiStore, pickBoard, shareBoard } from "./stores.ts";
import type { BoardMenuPane, BoardState, Ticket, UiState } from "./stores.ts";

/** Changes that touch a card as its person sees it: they count as unread. */
const CARD_TOUCHING = new Set(["ticket_created", "state_changed", "ticket_updated", "comment_created", "comment_ai_omission_changed", "agent_claimed", "checkpoint_requested", "agent_completed"]);

/** How long a tab stays hidden before it lets its stream go. */
const LET_GO_MS = 5 * 60_000;
/** After coming back, changes heard this soon are the ones missed: marked unread and read once, without a toast each. */
const CATCH_UP_MS = 2000;
/** The keys an event's data carries for who made it (core's WHO_KEYS, copied: importing a value from the core would pull it into the first load). */
const WHO = new Set(["actor_type", "actor_id", "tab"]);

export interface NavigateTo {
  boardId?: string;
  boardSlug?: string;
  view?: Route["view"];
  ticketId?: string;
  tab?: SettingsTab | "";
}

/** What the page that frames Orbit does for it, once the frame's code has loaded. */
export interface FrameHost {
  /** Opens a whole web address a person stored (a card's Nebula link) where the host chooses. */
  open(url: string): void;
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage: the choice lasts this visit.
  }
}

export class OrbitApp {
  readonly client: OrbitClient;
  readonly board: StoreApi<BoardState>;
  readonly ui: StoreApi<UiState>;
  private streamBoard = "";
  private stopStream: (() => void) | null = null;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  private wasDown = false;
  private wasLive = false;
  private started = false;
  /** The page that frames Orbit, on Orbit's own origin; null outside a frame. */
  host: FrameHost | null = null;
  private hostVisible = true;
  private readyNow: () => void = () => undefined;
  /** Settles once the first board read is done and the board is up. */
  readonly ready: Promise<void> = new Promise((resolve) => {
    this.readyNow = resolve;
  });
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private letGo = false;
  private lastChange: string | null = null;
  private cameBackAt = 0;
  /** When the stream last opened: what it replays right after is history, never a glow. */
  private liveAt = 0;
  /** A change that glows waits for the board's next read. */
  private glowWaits = false;

  constructor(client: OrbitClient) {
    this.client = client;
    this.board = createBoardStore();
    this.ui = createUiStore();
  }

  /**
   * Starts reading the board the address names, once. The entry calls it
   * before React's first render, so the read and React's start overlap.
   */
  prime(): void {
    if (this.started) return;
    this.started = true;
    void this.first();
  }

  /** Reads the board the address names, then follows the address and the board's changes. Returns the stop. */
  start(): () => void {
    const onPop = (): void => void this.applyRoute();
    const onVisibility = (): void => {
      this.seen(!document.hidden && this.shownByHost);
    };
    addEventListener("popstate", onPop);
    // Only a server's stream costs anyone anything; the in-page edition hears its other tabs for free.
    if (edition === "full") document.addEventListener("visibilitychange", onVisibility);
    this.prime();
    let stopFrame: (() => void) | null = null;
    let stopped = false;
    // Only a page in another page's frame loads the frame's code; alone, Orbit sends and hears nothing.
    if (window.parent !== window) {
      void import("../frame/bridge.ts").then(({ startFrame }) => {
        if (!stopped) stopFrame = startFrame(this);
      });
    }
    return () => {
      stopped = true;
      stopFrame?.();
      removeEventListener("popstate", onPop);
      document.removeEventListener("visibilitychange", onVisibility);
      if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
      this.hiddenTimer = null;
      this.letGo = false;
      this.stopStream?.();
      this.stopStream = null;
      this.streamBoard = "";
      if (this.reloadTimer) clearTimeout(this.reloadTimer);
    };
  }

  /** The tab was hidden or shown: hidden long enough, it lets the stream go; shown, it takes it up where it left off. */
  private seen(visible: boolean): void {
    if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
    this.hiddenTimer = null;
    if (!visible) {
      this.hiddenTimer = setTimeout(() => {
        this.hiddenTimer = null;
        if (!this.stopStream) return;
        this.stopStream();
        this.stopStream = null;
        this.letGo = true;
      }, LET_GO_MS);
      return;
    }
    if (!this.letGo) return;
    this.letGo = false;
    this.cameBackAt = Date.now();
    this.follow(this.streamBoard, this.lastChange);
    this.reloadSoon();
  }

  private async first(): Promise<void> {
    const route = parseHash(location.hash);
    if (route?.boardSlug) this.board.setState({ boardSlug: route.boardSlug });
    try {
      await this.load();
    } catch {
      // Said in a toast; the app stays up with nothing loaded.
    }
    if (route) await this.applyRoute();
    else this.syncUrl({ replace: true });
    // The board is up: the build's warm-up may now fetch the on-demand chunks.
    document.dispatchEvent(new Event("orbit:ready"));
    this.readyNow();
  }

  /** Where a request about the current board says to look. */
  hint(): Hint {
    const { boardId } = this.board.getState();
    return boardId ? { board_id: boardId } : {};
  }

  /** Runs a request; a refusal is said in a toast and thrown on. */
  async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      this.sayRefusal(error);
      throw error;
    }
  }

  /** Says a refusal in a toast; in a frame whose session ended, the frame's Sign in again says it instead. */
  sayRefusal(error: unknown): void {
    if (this.host && sessionEnded()) return;
    toast.error(errorMessage(error));
  }

  /**
   * Whether the page that frames Orbit shows it. A frame the host hides still
   * calls its document visible, so this is the host's word for it. Shown again,
   * the board catches up on what changed meanwhile (and after a sign-in).
   */
  setHostVisible(visible: boolean): void {
    const was = this.hostVisible;
    this.hostVisible = visible;
    // A frame the host hides still calls its document visible, so the host's word runs the
    // hidden-tab rule too: hidden long enough, the stream goes; shown, it comes back.
    if (edition === "full") this.seen(!document.hidden && visible);
    if (visible && (!was || sessionEnded())) this.reloadSoon();
  }

  /** The host's last word on whether it shows Orbit: true outside a frame. */
  get shownByHost(): boolean {
    return this.hostVisible;
  }

  /** Reads the board (bootstrap) and shows it. */
  async load(): Promise<void> {
    this.closePopovers();
    const { boardId, boardSlug } = this.board.getState();
    const hint: Hint = boardId ? { board_id: boardId } : boardSlug ? { board: boardSlug } : {};
    const data = await this.call(() => this.client.bootstrap(hint));
    this.show(data);
  }

  private show(data: Parameters<typeof shareBoard>[1]): void {
    const state = this.board.getState();
    const board = pickBoard(data, state.boardId, state.boardSlug);
    const boardId = board?.id ?? "";
    this.board.setState({ ...shareBoard(state, data, boardId), boardId, boardSlug: board?.slug ?? "" });
    seedReadIfNeeded(boardId, data.tickets.filter((t) => t.board_id === boardId));
    if (boardId !== this.streamBoard) this.follow(boardId);
  }

  /** Reads the board again soon: a burst of changes is one read. */
  reloadSoon(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null;
      const { boardId, boardSlug } = this.board.getState();
      const hint: Hint = boardId ? { board_id: boardId } : boardSlug ? { board: boardSlug } : {};
      const glows = this.glowWaits;
      const started = Date.now();
      this.glowWaits = false;
      this.call(() => this.client.bootstrap(hint)).then(
        (data) => {
          this.show(data);
          // The glow goes on once the read the change caused is shown, so its redraw keeps it.
          if (glows) void import("../board/glow.ts").then((glow) => glow.land(started));
        },
        () => undefined
      );
    }, 300);
  }

  /** A card a write answered with, shown at once, before the change's read. */
  upsertTicket(ticket: Partial<Ticket> & { id: string }): void {
    const state = this.board.getState();
    const data = state.data;
    if (!data) return;
    const index = data.tickets.findIndex((t) => t.id === ticket.id);
    const previous = index >= 0 ? data.tickets[index] : undefined;
    if (!previous && !("board_id" in ticket)) return;
    const merged = {
      ...previous,
      ...ticket,
      labels: ticket.labels ?? previous?.labels ?? [],
      comment_count: ticket.comment_count ?? previous?.comment_count ?? 0,
      child_count: ticket.child_count ?? previous?.child_count ?? 0,
      parent_ticket: ticket.parent_ticket ?? previous?.parent_ticket ?? null
    } as Ticket;
    const tickets = data.tickets.slice();
    if (index >= 0) tickets.splice(index, 1, merged);
    else tickets.push(merged);
    tickets.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
    this.board.setState(shareBoard(state, { ...data, tickets: withFamilies(tickets) }, state.boardId));
  }

  /** A board a write answered with (its name, notes, settings), shown at once. */
  upsertBoard(board: Partial<Bootstrap["boards"][number]> & { id: string }): void {
    const state = this.board.getState();
    const data = state.data;
    if (!data) return;
    const boards = data.boards.map((b) => (b.id === board.id ? { ...b, ...board } : b));
    this.board.setState({ data: { ...data, boards }, ...(board.id === state.boardId && board.slug ? { boardSlug: board.slug } : {}) });
  }

  // ------------------------------------------------------------------ live

  private follow(boardId: string, after: string | null = null): void {
    this.stopStream?.();
    this.stopStream = null;
    this.streamBoard = boardId;
    this.lastChange = after;
    this.wasDown = false;
    this.wasLive = false;
    if (!boardId) return;
    // A board opened while the tab's stream is let go is followed when the tab is shown.
    if (this.letGo) return;
    this.stopStream = this.client.changes(boardId, (change) => this.onChange(change), {
      after,
      onState: (stream) => {
        this.board.setState({ stream });
        if (stream === "live") {
          this.liveAt = Date.now();
          if (this.wasDown) toast.success("Live updates reconnected");
          this.wasDown = false;
          this.wasLive = true;
        } else if (stream === "down" && this.wasLive && !this.wasDown) {
          this.wasDown = true;
          toast.warning("Live updates disconnected. Retrying…");
        }
      }
    });
  }

  private onChange(change: BoardChange): void {
    this.lastChange = change.id;
    const { boardId, data } = this.board.getState();
    const type = change.type;
    const ticket = change.ticket_id ? data?.tickets.find((t) => t.id === change.ticket_id) : undefined;
    // The dot follows the glow, by the glow's own rule: a change this tab didn't make is one to look
    // at here, the person's own from another tab or device included.
    if (change.ticket_id) {
      if (change.tab === tabId) markRead(boardId, change.ticket_id, change.timestamp);
      else if (type === "ticket_deleted") clearUnread(boardId, change.ticket_id);
      else if (CARD_TOUCHING.has(type)) bumpUnread(boardId, change.ticket_id);
    }
    if (Date.now() - this.cameBackAt > CATCH_UP_MS) this.say(type, change, ticket);
    this.glow(change);
    this.reloadSoon();
  }

  /**
   * Whether a change glows, and where: anything this tab didn't make (another
   * device, another person, an agent) on its card, and in the open card on the
   * part it changed. Nothing glows while the stream catches up after opening,
   * reconnecting or the tab coming back.
   */
  private glow(change: BoardChange): void {
    const id = change.ticket_id;
    const type = change.type;
    const now = Date.now();
    if (!id || change.tab === tabId || !CARD_TOUCHING.has(type) || type === "comment_ai_omission_changed") return;
    if (now - Math.max(this.cameBackAt, this.liveAt) <= CATCH_UP_MS) return;
    const route = this.ui.getState().route;
    // An edit's event names the fields it changed as its keys.
    const parts = route.view !== "ticket" || route.ticketId !== id ? [] : type === "comment_created" ? ["comment"] : type === "state_changed" ? ["state"] : type === "ticket_updated" ? Object.keys(change.data) : [];
    this.glowWaits = true;
    void import("../board/glow.ts").then((glow) => glow.want(id, parts, now));
  }

  /** The toast for a change, if it has one. */
  private say(type: string, change: BoardChange, ticket: Ticket | undefined): void {
    const text = (value: unknown): string => (typeof value === "string" ? value : "");
    switch (type) {
      case "ticket_created": {
        const title = text(change.data.title);
        toast.success(`Card created: ${title || "New card"}`);
        return;
      }
      case "state_changed":
        toast.info(`${ticket ? `#${ticket.number} ${ticket.title}` : "Card"} → ${text(change.data.to)}`);
        return;
      case "ticket_updated": {
        // An edit's event names the fields it changed as its keys, beside who made it.
        const fields = Object.keys(change.data)
          .filter((key) => !WHO.has(key))
          .map((key) => key.replace(/_/g, " "))
          .join(", ");
        toast.info(`${ticket ? `#${ticket.number}` : "Card"} updated${fields ? `: ${fields}` : ""}`);
        return;
      }
      case "comment_created":
        toast.info(`New comment on ${ticket ? `#${ticket.number}` : "ticket"}`);
        return;
      case "agent_claimed":
        toast.info(`Agent claimed ${ticket ? `#${ticket.number} ${ticket.title}` : "a ticket"}`);
        return;
      case "checkpoint_requested":
        toast.warning(`${ticket ? `#${ticket.number}` : "A card"} has a question for you`);
        return;
      case "agent_completed":
        toast.success(`Agent completed ${ticket ? `#${ticket.number} ${ticket.title}` : "a ticket"}`);
        return;
      default:
        return;
    }
  }

  // ---------------------------------------------------------------- routes

  private routeFor(to: NavigateTo): Route {
    const { data, boardSlug } = this.board.getState();
    const boards = data?.boards ?? [];
    const byId = to.boardId ? boards.find((b) => b.id === to.boardId || b.slug === to.boardId) : undefined;
    const slug = to.boardSlug ?? byId?.slug ?? to.boardId ?? boardSlug;
    const view = to.view ?? "board";
    return {
      boardSlug: slug,
      view,
      ticketId: view === "ticket" ? (to.ticketId ?? "") : "",
      tab: view === "settings" ? normalizeSettingsTab(to.tab || this.ui.getState().settingsTab) : ""
    };
  }

  /** Goes to an address: a board, a card, or Settings and a tab. */
  async navigate(to: NavigateTo, { replace = false }: { replace?: boolean } = {}): Promise<void> {
    const hash = buildHash(this.routeFor(to));
    if (location.hash !== hash) {
      if (replace) history.replaceState(null, "", hash);
      else history.pushState(null, "", hash);
    }
    await this.applyRoute();
  }

  /** Puts the address in step with what's shown, without showing anything new. */
  syncUrl({ replace = false }: { replace?: boolean } = {}): void {
    const { route } = this.ui.getState();
    const hash = buildHash({ ...route, boardSlug: this.board.getState().boardSlug || route.boardSlug });
    if (location.hash === hash) return;
    if (replace) history.replaceState(null, "", hash);
    else history.pushState(null, "", hash);
  }

  /** Shows what the address names. */
  async applyRoute(): Promise<void> {
    const parsed = parseHash(location.hash);
    const route = parsed ?? EMPTY_ROUTE;
    const state = this.board.getState();
    const boards = state.data?.boards ?? [];
    const routeBoard = route.boardSlug ? (boards.find((b) => b.slug === route.boardSlug) ?? boards.find((b) => b.id === route.boardSlug)) : undefined;
    const previous = state.boardId;
    if (routeBoard) this.board.setState({ boardId: routeBoard.id, boardSlug: routeBoard.slug });
    else if (route.boardSlug) this.board.setState({ boardSlug: route.boardSlug });
    // A board named by its id, or an address the app writes another way: put the canonical one in place.
    if (parsed && routeBoard) {
      const canonical = buildHash({ ...route, boardSlug: routeBoard.slug });
      if (canonical !== location.hash) history.replaceState(null, "", canonical);
    }
    const ui: Partial<UiState> = { route: { ...route, boardSlug: routeBoard?.slug ?? route.boardSlug }, popover: null, cardMenu: null };
    if (route.view === "settings" && route.tab) {
      ui.settingsTab = route.tab;
      save("mab_settings_tab", route.tab);
    }
    this.ui.setState(ui);
    const now = this.board.getState().boardId;
    if (now && now !== previous) await this.load().catch(() => undefined);
  }

  // ------------------------------------------------------------------ UI

  closePopovers(): void {
    const ui = this.ui.getState();
    if (ui.popover === "board-menu" || ui.popover === "create" || ui.cardMenu) this.ui.setState({ popover: ui.popover === "board-menu" || ui.popover === "create" ? null : ui.popover, cardMenu: null });
  }

  openBoardMenu(pane: BoardMenuPane = "list"): void {
    this.ui.setState({ popover: "board-menu", boardMenuPane: pane, cardMenu: null });
  }

  openCreate(laneId = ""): void {
    this.ui.setState({ popover: "create", createLaneId: laneId, cardMenu: null });
  }

  closePopover(which: NonNullable<UiState["popover"]>): void {
    if (this.ui.getState().popover === which) this.ui.setState({ popover: null });
  }

  /** Opens a card's drawer, or Settings. */
  openTicket(ticketId: string): Promise<void> {
    return this.navigate({ view: "ticket", ticketId });
  }

  closeDrawer(): Promise<void> {
    return this.navigate({ view: "board" });
  }

  openSettings(tab?: SettingsTab): Promise<void> {
    return this.navigate({ view: "settings", tab: tab ?? this.ui.getState().settingsTab });
  }

  /** Connect your agents: Settings, AI, where that section comes first (on a computer's Orbit). */
  async openConnectAgents(): Promise<void> {
    this.ui.setState({ helpOpen: false });
    if (!features.ai) {
      toast.info("Agents connect to Orbit on your computer: npm i -g @starlove/orbit, then orbit run.");
      return;
    }
    if (!this.board.getState().boardId) {
      this.openBoardMenu("new");
      return;
    }
    await this.openSettings("ai");
  }

  setShowPriority(show: boolean): void {
    save("mab_show_priority", String(show));
    this.ui.setState({ showPriority: show });
  }

  toggleExpanded(ticketId: string): void {
    const { [ticketId]: was, ...rest } = this.ui.getState().expanded;
    this.ui.setState({ expanded: was ? rest : { ...rest, [ticketId]: true } });
  }
}

/**
 * Each card's epic line and each epic's count of cards inside, worked out
 * again over the board's cards, so a change of epic, a title or a lane shows on
 * every card it touches at once. A card whose line and count are unchanged
 * stays the same object, so only the cards that changed redraw.
 */
function withFamilies(tickets: Ticket[]): Ticket[] {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const children = new Map<string, number>();
  for (const t of tickets) if (t.parent_ticket_id) children.set(t.parent_ticket_id, (children.get(t.parent_ticket_id) ?? 0) + 1);
  return tickets.map((t) => {
    const child_count = children.get(t.id) ?? 0;
    const parent = t.parent_ticket_id ? byId.get(t.parent_ticket_id) : undefined;
    // An epic that isn't among the open cards (archived) keeps the line the server gave.
    const parent_ticket = !t.parent_ticket_id
      ? null
      : parent
        ? { id: parent.id, board_id: parent.board_id, board_slug: parent.board_slug, number: parent.number, title: parent.title, type: parent.type, state_name: parent.state_name, state_role: parent.state_role, priority: parent.priority }
        : t.parent_ticket?.id === t.parent_ticket_id
          ? t.parent_ticket
          : null;
    if (child_count === t.child_count && sameCompact(parent_ticket, t.parent_ticket)) return t;
    return { ...t, child_count, parent_ticket: sameCompact(parent_ticket, t.parent_ticket) ? t.parent_ticket : parent_ticket };
  });
}

function sameCompact(a: Ticket["parent_ticket"], b: Ticket["parent_ticket"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.number === b.number && a.title === b.title && a.type === b.type && a.state_name === b.state_name && a.state_role === b.state_role && a.priority === b.priority && a.board_slug === b.board_slug;
}
