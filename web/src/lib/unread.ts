// Per-card "unread updates", kept in this browser (localStorage), so no
// server change is needed. Each card has the time its person last looked
// (readAt) and how many changes made anywhere but this tab came since (count):
// the card shows a dot for one, a number for more. So the dot shows wherever a
// change glows, the person's own from another device included.
//
// A card is read when its person opens it, when the change was made in this tab, and,
// once per board, when the board is first seen, so a first visit doesn't light
// up every card.

import { create } from "zustand";

const READ_KEY = (boardId: string): string => `mab_card_read:${boardId}`;
const SEEDED_KEY = (boardId: string): string => `mab_card_read_seeded:${boardId}`;

interface Entry {
  readAt: string | null;
  count: number;
}

const cache = new Map<string, Map<string, Entry>>();

/** Bumped on every change; each card's selector reads its own count, so only cards whose count changed redraw. */
const useUnreadStore = create<{ version: number }>(() => ({ version: 0 }));
const changed = (): void => {
  useUnreadStore.setState((s) => ({ version: s.version + 1 }));
};

function normalize(raw: unknown): Entry {
  if (!raw) return { readAt: null, count: 0 };
  if (typeof raw === "string") return { readAt: raw, count: 0 };
  const value = raw as { readAt?: unknown; count?: unknown };
  return { readAt: typeof value.readAt === "string" ? value.readAt : null, count: Number(value.count) || 0 };
}

function mapFor(boardId: string): Map<string, Entry> {
  let entries = cache.get(boardId);
  if (entries) return entries;
  entries = new Map();
  try {
    const raw = localStorage.getItem(READ_KEY(boardId));
    if (raw) for (const [id, value] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) entries.set(id, normalize(value));
  } catch {
    // Unreadable or blocked storage: start empty.
  }
  cache.set(boardId, entries);
  return entries;
}

function persist(boardId: string): void {
  const entries = cache.get(boardId);
  if (!entries) return;
  try {
    localStorage.setItem(READ_KEY(boardId), JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage full or blocked: the counts live for this visit.
  }
  changed();
}

function seeded(boardId: string): boolean {
  try {
    return localStorage.getItem(SEEDED_KEY(boardId)) === "1";
  } catch {
    return false;
  }
}

export function unreadCount(boardId: string, ticketId: string): number {
  if (!boardId || !ticketId) return 0;
  const entry = mapFor(boardId).get(ticketId);
  // A card with no entry appeared after the board was first seen: one change.
  if (!entry) return seeded(boardId) ? 1 : 0;
  return entry.count;
}

export function markRead(boardId: string, ticketId: string, timestamp?: string | null): void {
  if (!boardId || !ticketId) return;
  const entries = mapFor(boardId);
  const entry = entries.get(ticketId);
  if (entry && entry.count === 0 && entry.readAt && timestamp && entry.readAt >= timestamp) return;
  entries.set(ticketId, { count: 0, readAt: timestamp || entry?.readAt || null });
  persist(boardId);
}

export function bumpUnread(boardId: string, ticketId: string): void {
  if (!boardId || !ticketId) return;
  const entries = mapFor(boardId);
  const entry = entries.get(ticketId) ?? { readAt: null, count: 0 };
  entries.set(ticketId, { ...entry, count: entry.count + 1 });
  persist(boardId);
}

export function clearUnread(boardId: string, ticketId: string): void {
  if (!boardId || !ticketId) return;
  if (!mapFor(boardId).delete(ticketId)) return;
  persist(boardId);
}

/** The first time a board is seen, every card on it starts read. */
export function seedReadIfNeeded(boardId: string, tickets: readonly { id: string; updated_at?: string | null }[]): void {
  if (!boardId || seeded(boardId)) return;
  const entries = mapFor(boardId);
  for (const ticket of tickets) {
    if (!entries.has(ticket.id) && ticket.updated_at) entries.set(ticket.id, { readAt: ticket.updated_at, count: 0 });
  }
  try {
    localStorage.setItem(SEEDED_KEY(boardId), "1");
  } catch {
    // Blocked storage: seeded again next visit, which is harmless.
  }
  persist(boardId);
}

/** The card's unread count; the card redraws only when it changes. */
export function useUnreadCount(boardId: string, ticketId: string): number {
  return useUnreadStore(() => unreadCount(boardId, ticketId));
}
