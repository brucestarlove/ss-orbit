// A card's link to a Nebula file or folder. It opens in a new tab, so jumping
// to Nebula never loses the board; in the Suite's frame, the shell opens it
// (`open`), in its own Nebula when it can. The link is added or changed in a small
// form in its place; a link Orbit wouldn't keep is refused in words, and
// removing one offers Undo.

import { useLayoutEffect, useRef, useState } from "react";
import type { SubmitEvent, KeyboardEvent } from "react";
import { parseNebulaUrl } from "../../../src/core/nebula-link.ts";
import { useOrbit } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { toast } from "../ui/toast.ts";
import type { CardActions } from "./detail.ts";
import { nebulaLinkLabel } from "./nebula-label.ts";

const NEBULA_LINK_HELP = "Paste a web link to a Nebula file or folder. It starts with https://";

interface Editing {
  draft: string;
  invalid: boolean;
}

export function NebulaLink({ nebulaUrl, patch }: { nebulaUrl: string; patch: CardActions["patch"] }) {
  const app = useOrbit();
  const href = parseNebulaUrl(nebulaUrl) || "";
  // In a frame the host opens it (in its own Nebula, or a new tab); alone, a new tab.
  const framed = window.parent !== window;
  const [editing, setEditing] = useState<Editing | null>(null);
  const host = useRef<HTMLDivElement>(null);
  // Focus goes to the field once when the form opens, and back to the row's button once it closes.
  const focusField = useRef(false);
  const focusRow = useRef(false);

  useLayoutEffect(() => {
    if (editing || !focusRow.current) return;
    focusRow.current = false;
    host.current?.querySelector<HTMLElement>('[data-nebula-action="edit"]')?.focus();
  }, [editing]);

  const startEdit = (): void => {
    focusField.current = true;
    setEditing({ draft: href, invalid: false });
  };
  const leave = (): void => {
    focusRow.current = true;
    setEditing(null);
  };
  const placeField = (el: HTMLInputElement | null): void => {
    if (!el || !focusField.current) return;
    focusField.current = false;
    el.focus();
    el.select();
  };

  const save = (value: string): Promise<boolean> => patch({ nebula_url: value });

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!editing) return;
    const kept = parseNebulaUrl(editing.draft);
    if (kept === null) {
      setEditing({ ...editing, invalid: true });
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    if (kept !== href) await save(kept);
    // Saved or refused (a refusal is said in a toast), the row comes back.
    leave();
  };

  const remove = async (): Promise<void> => {
    const was = href;
    if (await save("")) toast.info("Nebula link removed.", { duration: 6000, action: { label: "Undo", onClick: () => void save(was) } });
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== "Escape") return;
    // Escape leaves the form only, not the drawer around it.
    event.preventDefault();
    event.stopPropagation();
    leave();
  };

  return (
    <div ref={host} className={`nebula-link${editing ? " is-editing" : ""}`} data-nebula-link="">
      {editing ? (
        <form className="nebula-link-form" noValidate onSubmit={(event) => void submit(event)}>
          <span className="nebula-glyph" aria-hidden="true" />
          <input
            ref={placeField}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            className="nebula-link-input meta-inline-input"
            placeholder="https://nebula.starscape.app/app/p/..."
            aria-label="Link to a Nebula file or folder"
            aria-describedby="nebulaLinkError"
            aria-invalid={editing.invalid ? "true" : undefined}
            value={editing.draft}
            onChange={(event) => setEditing({ draft: event.currentTarget.value, invalid: false })}
            onKeyDown={keyDown}
          />
          <button type="submit" className="detail-action-btn nebula-link-save">
            Save
          </button>
          <button type="button" className="detail-action-btn" data-variant="ghost" data-nebula-action="cancel" onClick={leave}>
            Cancel
          </button>
          <p className="nebula-link-error" id="nebulaLinkError" hidden={!editing.invalid}>
            {editing.invalid ? NEBULA_LINK_HELP : ""}
          </p>
        </form>
      ) : href ? (
        <>
          <a
            className="nebula-link-open"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={href}
            onClick={(event) => {
              if (!app.host || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              app.host.open(href);
            }}
          >
            <span className="nebula-glyph" aria-hidden="true" />
            <span className="nebula-link-text">
              <span className="nebula-link-label">{nebulaLinkLabel(href)}</span>{" "}
              <span className="nebula-link-meta">{framed ? "Open in Nebula" : "Open in Nebula, in a new tab"}</span>
            </span>
            <svg className="nebula-link-out" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 16L16 8M10 8h6v6" />
            </svg>
          </a>
          <button type="button" className="nebula-link-action" data-variant="ghost" data-nebula-action="edit" title="Change the Nebula link" aria-label="Change the Nebula link" onClick={startEdit}>
            Change
          </button>
          <button
            type="button"
            className="nebula-link-action nebula-link-remove"
            data-variant="ghost"
            data-nebula-action="remove"
            title="Remove the Nebula link"
            aria-label="Remove the Nebula link"
            onClick={() => void remove()}
          >
            <CloseIcon />
          </button>
        </>
      ) : (
        <button type="button" className="nebula-link-add" data-variant="ghost" data-nebula-action="edit" onClick={startEdit}>
          <span className="nebula-glyph" aria-hidden="true" />
          <span>Link a Nebula file or folder</span>
        </button>
      )}
    </div>
  );
}
