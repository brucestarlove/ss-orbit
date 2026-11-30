// Quick menu: the Related Links editor, under its item in Edit. A card per
// link (a Name field, a Link field, Save, and an X that removes it), then
// "Add a link". A saved link's card also has arrows that move it up and down
// the list. Each card keeps what its person typed until it is saved or put
// back, and a removal can be taken back for a few seconds, here.
//
// The links are the board's (the adapter's `links`), so every change is a
// request that replaces the whole list. Changes go one after another, each
// applied to the list the one before it left, so two quick changes (a removal
// and its Undo) are never lost or reordered. While a card's save is on its way
// its Save says so and can't be pressed again; a refusal keeps what was typed
// and says why under the card. A change from another screen redraws the other
// cards and leaves a half-typed one alone; a card whose link was removed there
// stays and says so.
//
// Escape inside a field puts that card back and never closes the menu: the
// card says it is a layer (data-layer) while focus is in it, which the menu's
// Escape handling already honours (./usePageListeners.ts).

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { KeyboardEvent, SubmitEvent } from "react";
import { Icon } from "./icons.tsx";
import { MAX_LINKS, MAX_NAME, cleanLink, newLinkId } from "./links.ts";
import { useMenu } from "./menu-context.ts";
import { UNDO_MS } from "./model.ts";
import type { MenuLink } from "./model.ts";
import { QM } from "./parts.tsx";

const FULL = `A board keeps at most ${MAX_LINKS} links.`;
const GONE = "This link was removed on another screen. Save puts it back.";

const words = (error: unknown): string => (error instanceof Error && error.message ? error.message : "That didn't save. Try again.");

/** A change to the list: the next list, null when there is nothing to send, or the reason it can't be made. */
type Change = (list: MenuLink[]) => MenuLink[] | null | string;

interface CardProps {
  /** The card's key in the editor: the link's id, or a new card's own key. */
  cardKey: string;
  /** The stored link, or null for a card that adds one. */
  link: MenuLink | null;
  /** Names the card's controls. */
  uid: string;
  /** The link was removed on another screen; Save puts it back. */
  gone: boolean;
  /** Why the last removal or move of this card didn't happen. */
  refusal: string | null;
  /** Whether the card can move up and down: null for a card that isn't in the saved list (a new one, one removed elsewhere). */
  moves: { up: boolean; down: boolean } | null;
  /** Focus goes to the Name field once this card is drawn. */
  wantsFocus: boolean;
  onFocused: () => void;
  /** Saves the cleaned name and address: resolves once saved, rejects with words to show. */
  onSave: (cardKey: string, name: string, url: string) => Promise<void>;
  onRemove: (cardKey: string) => void;
  onMove: (cardKey: string, by: -1 | 1) => void;
  /** The card holds a draft or focus, so a change from elsewhere must not take it away. */
  onActive: (cardKey: string, active: boolean) => void;
}

function LinkCard({ cardKey, link, uid, gone, refusal, moves, wantsFocus, onFocused, onSave, onRemove, onMove, onActive }: CardProps) {
  // What the person typed; null shows what is stored (so a change from elsewhere shows, and typing is never overwritten).
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [inside, setInside] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  const name = nameDraft ?? link?.name ?? "";
  const url = urlDraft ?? link?.url ?? "";
  const cleaned = cleanLink({ name, url });
  const changed = link ? name !== link.name || url !== link.url : name !== "" || url !== "";
  const canSave = (changed || gone) && cleaned.ok;
  const reason = touched && !cleaned.ok ? cleaned : null;
  const active = changed || busy || inside;

  const putBack = (): void => {
    setNameDraft(null);
    setUrlDraft(null);
    setTouched(false);
    setFailed(null);
  };

  // The menu's Escape asks a layer to dismiss itself before it would close the menu.
  const dismiss = useEffectEvent(putBack);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const on = (): void => dismiss();
    el.addEventListener("qm-dismiss", on);
    return () => el.removeEventListener("qm-dismiss", on);
  }, []);

  const focused = useEffectEvent(onFocused);
  useEffect(() => {
    if (!wantsFocus) return;
    nameRef.current?.focus();
    focused();
  }, [wantsFocus]);

  const tell = useEffectEvent((on: boolean) => onActive(cardKey, on));
  useEffect(() => {
    tell(active);
  }, [active]);

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy) return;
    if (!cleaned.ok) {
      setTouched(true);
      return;
    }
    if (!canSave) return;
    // What was typed when Save was pressed: typing on while it is on its way is kept.
    const sentName = nameDraft;
    const sentUrl = urlDraft;
    setBusy(true);
    setFailed(null);
    onSave(cardKey, cleaned.name, cleaned.url).then(
      () => {
        // Save goes quiet once nothing differs; focus stays in the card.
        if (document.activeElement === saveRef.current) nameRef.current?.focus();
        setBusy(false);
        setTouched(false);
        setNameDraft((d) => (d === sentName ? null : d));
        setUrlDraft((d) => (d === sentUrl ? null : d));
      },
      (error: unknown) => {
        setBusy(false);
        setFailed(words(error));
      }
    );
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") setTouched(true);
  };

  const urlId = `${uid}-url`;
  const nameId = `${uid}-name`;
  const noteId = `${uid}-note`;
  const urlError = reason && reason.field === "url" ? `${urlId}-error` : undefined;
  const nameError = reason && reason.field === "name" ? `${nameId}-error` : undefined;
  const label = link ? link.name : "this new link";
  const note = failed ?? refusal ?? (gone ? GONE : null);

  return (
    <div
      ref={rootRef}
      className={gone ? "qm-edit-card is-gone" : "qm-edit-card"}
      data-layer={inside ? "" : undefined}
      aria-busy={busy || undefined}
      onFocus={() => setInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setInside(false);
      }}
    >
      <form className="qm-edit-card-form" onSubmit={submit} noValidate>
        <div className="qm-edit-field">
          <label className="qm-edit-label" htmlFor={nameId}>
            Name
          </label>
          <input
            ref={nameRef}
            id={nameId}
            type="text"
            className="qm-edit-input"
            data-fk={`link-name-${uid}`}
            value={name}
            maxLength={MAX_NAME}
            autoComplete="off"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError}
            onChange={(event) => {
              setNameDraft(event.currentTarget.value);
              setFailed(null);
            }}
            onKeyDown={onKey}
          />
          {nameError && reason ? (
            <p className="qm-edit-error" id={nameError}>
              {reason.reason}
            </p>
          ) : null}
        </div>
        <div className="qm-edit-field">
          <label className="qm-edit-label" htmlFor={urlId}>
            Link
          </label>
          <div className="qm-edit-row">
            <input
              id={urlId}
              type="text"
              inputMode="url"
              className="qm-edit-input"
              data-fk={`link-url-${uid}`}
              value={url}
              placeholder="https://"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={urlError ? true : undefined}
              aria-describedby={urlError}
              onChange={(event) => {
                setUrlDraft(event.currentTarget.value);
                setFailed(null);
              }}
              onBlur={() => {
                if (url.trim() !== "" || link) setTouched(true);
              }}
              onKeyDown={onKey}
            />
            <button
              {...QM}
              ref={saveRef}
              type="submit"
              className="qm-text-btn qm-edit-save"
              data-act="save-link"
              data-fk={`link-save-${uid}`}
              disabled={!canSave && !busy}
              aria-disabled={busy || undefined}
              aria-describedby={note ? noteId : undefined}
            >
              {busy ? "Saving\u2026" : "Save"}
            </button>
          </div>
          {urlError && reason ? (
            <p className="qm-edit-error" id={urlError}>
              {reason.reason}
            </p>
          ) : null}
        </div>
      </form>
      {note ? (
        <p className={failed || refusal ? "qm-edit-error qm-edit-said" : "qm-edit-note qm-edit-said"} id={noteId}>
          {note}
        </p>
      ) : null}
      <div className="qm-edit-tools">
        {moves ? (
          <>
            <button {...QM} className="qm-icon-btn" data-act="link-up" data-fk={`link-up-${uid}`} aria-label={`Move ${label} up`} disabled={!moves.up} onClick={() => onMove(cardKey, -1)}>
              <Icon name="up" />
            </button>
            <button {...QM} className="qm-icon-btn" data-act="link-down" data-fk={`link-down-${uid}`} aria-label={`Move ${label} down`} disabled={!moves.down} onClick={() => onMove(cardKey, 1)}>
              <Icon name="down" />
            </button>
          </>
        ) : null}
        <button {...QM} className="qm-icon-btn qm-edit-remove" data-act="remove-link" data-fk={`link-remove-${uid}`} aria-label={link ? `Remove ${label}` : "Discard this new link"} onClick={() => onRemove(cardKey)}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}

/** A link just removed, and where it was, so Undo puts it back there. */
interface Removed {
  link: MenuLink;
  index: number;
  /** Undo is on its way. */
  undoing: boolean;
  /** Why Undo didn't happen. */
  error: string | null;
}

/** A line of the editor's list: a link's card, or the Undo line in a removed card's place. */
type Row = { kind: "card"; link: MenuLink; gone: boolean } | { kind: "undo" };

/** A link removed on another screen while its card here held a draft or focus. */
interface Orphan {
  link: MenuLink;
  index: number;
}

const without = (ids: string[], id: string): string[] => ids.filter((x) => x !== id);
const withId = (ids: string[], id: string): string[] => (ids.includes(id) ? ids : [...ids, id]);
const insertAt = (list: MenuLink[], index: number, link: MenuLink): MenuLink[] => [...list.slice(0, index), link, ...list.slice(index)];

export function LinkEditor({ id }: { id: string }) {
  const { adapter } = useMenu();
  const source = adapter.links;
  const items = source?.items ?? null;
  const list = items ?? [];
  /** Cards that add a link and aren't saved yet, by key. */
  const [fresh, setFresh] = useState<string[]>([]);
  const [made, setMade] = useState(0);
  const [removed, setRemoved] = useState<Removed | null>(null);
  /** Links this page removed: hidden at once, while the removal is on its way and while Undo can bring them back. */
  const [hiding, setHiding] = useState<string[]>([]);
  const [refusal, setRefusal] = useState<{ id: string; words: string } | null>(null);
  /** The arrow just pressed and the list it was pressed on: once the list changes, focus stays on that arrow, or goes to its pair when it has reached an end. */
  const moved = useRef<{ id: string; by: -1 | 1; was: MenuLink[] | null } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string[]>([]);
  const [orphans, setOrphans] = useState<Orphan[]>([]);
  const [seen, setSeen] = useState(items);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const undoRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  /** The changes on their way, one after another. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** The list the next change applies to: what the board last said, or what the last change here saved. */
  const base = useRef<MenuLink[]>(list);

  useEffect(() => {
    base.current = items ?? [];
  }, [items]);

  // The list changed (here or on another screen): a card holding a draft or focus whose link went
  // stays, saying so; one whose link came back is an ordinary card again.
  if (items !== seen) {
    setSeen(items);
    const now = new Set(list.map((l) => l.id));
    const lost = (seen ?? []).flatMap((link, index) => (!now.has(link.id) && active.includes(link.id) && !hiding.includes(link.id) ? [{ link, index }] : []));
    const kept = orphans.filter((o) => !now.has(o.link.id));
    if (lost.length || kept.length !== orphans.length) setOrphans([...kept, ...lost.filter((x) => !kept.some((o) => o.link.id === x.link.id))]);
  }

  const removedId = removed?.link.id ?? null;
  const undoing = removed?.undoing ?? false;
  // The Undo line goes after a few seconds (not while Undo is on its way); focus on it moves to Add a link rather than to nowhere.
  useEffect(() => {
    if (!removedId || undoing) return;
    const timer = setTimeout(() => {
      if (document.activeElement === undoRef.current) addRef.current?.focus();
      setRemoved(null);
      setHiding((ids) => without(ids, removedId));
    }, UNDO_MS);
    return () => clearTimeout(timer);
  }, [removedId, undoing]);
  useEffect(() => {
    if (removedId) undoRef.current?.focus();
  }, [removedId]);

  const full = list.length >= MAX_LINKS;

  /** Sends a change after the ones already on their way, applied to the list they leave. */
  const send = (change: Change): Promise<void> => {
    // The board in view now: a change sent before another board was opened still goes to its own board.
    const board = source;
    const run = queue.current.then(async () => {
      if (!board) throw new Error("Open a board to change its links.");
      const next = change(base.current);
      if (next === null) return;
      if (typeof next === "string") throw new Error(next);
      await board.save(next);
      base.current = next;
    });
    queue.current = run.catch(() => undefined);
    return run;
  };

  const saveLink = (link: MenuLink, name: string, url: string): Promise<void> =>
    send((now) => (now.some((l) => l.id === link.id) ? now.map((l) => (l.id === link.id ? { ...l, name, url } : l)) : GONE)).then(() => setSaid(`Saved ${name}`));

  const restore = (orphan: Orphan, name: string, url: string): Promise<void> =>
    send((now) => {
      const back = { id: orphan.link.id, name, url };
      if (now.some((l) => l.id === back.id)) return now.map((l) => (l.id === back.id ? back : l));
      return now.length >= MAX_LINKS ? FULL : insertAt(now, Math.min(orphan.index, now.length), back);
    }).then(() => {
      setOrphans((all) => all.filter((o) => o.link.id !== orphan.link.id));
      setFocusKey(orphan.link.id);
      setSaid(`Saved ${name}`);
    });

  const addLink = (key: string, name: string, url: string): Promise<void> => {
    const added: MenuLink = { id: newLinkId([...list, ...base.current].map((l) => l.id)), name, url };
    return send((now) => (now.length >= MAX_LINKS ? FULL : [...now, added])).then(() => {
      setFresh((keys) => keys.filter((k) => k !== key));
      setFocusKey(added.id);
      setSaid(`Added ${name}`);
    });
  };

  const removeLink = (link: MenuLink): void => {
    const index = list.findIndex((l) => l.id === link.id);
    setHiding((ids) => withId(ids, link.id));
    setRefusal(null);
    setRemoved({ link, index: Math.max(index, 0), undoing: false, error: null });
    setSaid(`Removed ${link.name}. Undo is available.`);
    send((now) => (now.some((l) => l.id === link.id) ? now.filter((l) => l.id !== link.id) : null)).catch((error: unknown) => {
      // Refused: the card comes back where it was and says why.
      setHiding((ids) => without(ids, link.id));
      setRemoved((r) => (r && r.link.id === link.id ? null : r));
      setRefusal({ id: link.id, words: words(error) });
      setFocusKey(link.id);
      setSaid(`Not removed: ${words(error)}`);
    });
  };

  const moveLink = (link: MenuLink, by: -1 | 1): void => {
    // Its neighbour among the cards shown: a link on its way out is no place to move past.
    const shown = list.filter((l) => !hiding.includes(l.id));
    const other = shown[shown.findIndex((l) => l.id === link.id) + by];
    if (!other) return;
    setRefusal(null);
    moved.current = { id: link.id, by, was: items };
    send((now) => {
      const from = now.findIndex((l) => l.id === link.id);
      const to = now.findIndex((l) => l.id === other.id);
      const mine = now[from];
      if (!mine || to < 0) return null;
      const next = now.filter((l) => l.id !== link.id);
      next.splice(to, 0, mine);
      return next;
    }).then(
      () => setSaid(`Moved ${link.name} ${by < 0 ? "up" : "down"}`),
      (error: unknown) => {
        moved.current = null;
        setRefusal({ id: link.id, words: words(error) });
        setSaid(`Not moved: ${words(error)}`);
      }
    );
  };

  // A moved card is the same element in a new place, which can drop focus, and an arrow at an end
  // goes off under it. Focus is put back only where the move left it nowhere.
  useEffect(() => {
    const move = moved.current;
    if (!move || items === move.was) return;
    moved.current = null;
    const arrow = (dir: "up" | "down"): HTMLButtonElement | null => rootRef.current?.querySelector<HTMLButtonElement>(`[data-fk="link-${dir}-${id}-${move.id}"]`) ?? null;
    const pressed = arrow(move.by < 0 ? "up" : "down");
    const pair = arrow(move.by < 0 ? "down" : "up");
    const target = pressed && !pressed.disabled ? pressed : pair && !pair.disabled ? pair : null;
    const at = document.activeElement;
    if (target && (at === document.body || at === pressed || at === pair)) target.focus({ preventScroll: true });
  }, [items, id]);

  const undo = (): void => {
    if (!removed || removed.undoing) return;
    const { link, index } = removed;
    setRemoved({ ...removed, undoing: true, error: null });
    send((now) => (now.some((l) => l.id === link.id) ? null : now.length >= MAX_LINKS ? FULL : insertAt(now, Math.min(index, now.length), link))).then(
      () => {
        setRemoved(null);
        setHiding((ids) => without(ids, link.id));
        setFocusKey(link.id);
        setSaid(`Restored ${link.name}`);
      },
      (error: unknown) => {
        setRemoved((r) => (r && r.link.id === link.id ? { ...r, undoing: false, error: words(error) } : r));
        setSaid(`Not restored: ${words(error)}`);
      }
    );
  };

  const addCard = (): void => {
    if (full) return;
    const key = `new-${made + 1}`;
    setMade(made + 1);
    setFresh([...fresh, key]);
    setFocusKey(key);
  };

  const markActive = (key: string, on: boolean): void => setActive((ids) => (on ? withId(ids, key) : without(ids, key)));
  const focusedCard = (): void => setFocusKey(null);

  const undoLine = removed ? (
    <div key="undo" className="qm-edit-undo" aria-busy={removed.undoing || undefined}>
      <span className="qm-edit-undo-text">{removed.error ? `Not restored: ${removed.error}` : `Removed ${removed.link.name}.`}</span>
      <button {...QM} ref={undoRef} className="qm-link-btn" data-act="undo-link" data-fk="link-undo" aria-disabled={removed.undoing || undefined} onClick={undo}>
        {removed.undoing ? "Putting it back\u2026" : "Undo"}
      </button>
    </div>
  ) : null;

  const saveCard = (key: string, name: string, url: string): Promise<void> => {
    if (fresh.includes(key)) return addLink(key, name, url);
    const orphan = orphans.find((o) => o.link.id === key);
    if (orphan) return restore(orphan, name, url);
    const link = list.find((l) => l.id === key);
    return link ? saveLink(link, name, url) : Promise.reject(new Error(GONE));
  };

  const removeCard = (key: string): void => {
    if (fresh.includes(key)) {
      setFresh((keys) => keys.filter((k) => k !== key));
      addRef.current?.focus();
    } else if (orphans.some((o) => o.link.id === key)) {
      setOrphans((all) => all.filter((o) => o.link.id !== key));
      addRef.current?.focus();
    } else {
      const link = list.find((l) => l.id === key);
      if (link) removeLink(link);
    }
  };

  const moveCard = (key: string, by: -1 | 1): void => {
    const link = list.find((l) => l.id === key);
    if (link) moveLink(link, by);
  };

  // What the list shows, in order: the board's links (less those removed here), a card whose link
  // went on another screen where it was, and the removed card's place holding its Undo line.
  const rows: Row[] = list.filter((l) => !hiding.includes(l.id)).map((link) => ({ kind: "card", link, gone: false }));
  for (const orphan of orphans) rows.splice(Math.min(orphan.index, rows.length), 0, { kind: "card", link: orphan.link, gone: true });
  if (removed) rows.splice(Math.min(removed.index, rows.length), 0, { kind: "undo" });

  const shownIds = list.filter((l) => !hiding.includes(l.id)).map((l) => l.id);

  return (
    <div ref={rootRef} className="qm-edit-links" id={id} role="group" aria-label="Related Links">
      {rows.map((row) =>
        row.kind === "undo" ? (
          undoLine
        ) : (
          <LinkCard
            key={row.link.id}
            cardKey={row.link.id}
            link={row.link}
            uid={`${id}-${row.link.id}`}
            gone={row.gone}
            refusal={refusal?.id === row.link.id ? refusal.words : null}
            moves={row.gone ? null : { up: shownIds.indexOf(row.link.id) > 0, down: shownIds.indexOf(row.link.id) < shownIds.length - 1 }}
            wantsFocus={focusKey === row.link.id}
            onFocused={focusedCard}
            onSave={saveCard}
            onRemove={removeCard}
            onMove={moveCard}
            onActive={markActive}
          />
        )
      )}
      {fresh.map((key) => (
        <LinkCard
          key={key}
          cardKey={key}
          link={null}
          uid={`${id}-${key}`}
          gone={false}
          refusal={null}
          moves={null}
          wantsFocus={focusKey === key}
          onFocused={focusedCard}
          onSave={saveCard}
          onRemove={removeCard}
          onMove={moveCard}
          onActive={markActive}
        />
      ))}
      <button {...QM} ref={addRef} className="qm-edit-add" data-act="add-link" data-fk="link-add" disabled={full} onClick={addCard}>
        <Icon name="plus" />
        <span>{full ? `Up to ${MAX_LINKS} links` : "Add a link"}</span>
      </button>
      <p className="qm-sr" role="status" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
