// Quick menu: Edit, where the sections are arranged. A column (a tab on a
// phone) per list; each section has a handle to drag it (mouse and pen),
// arrows to move it, and a switch to show or hide it.

import type { ReactNode } from "react";
import type { Direction } from "./arrange.ts";
import type { Column, Section } from "./config.ts";
import { Icon } from "./icons.tsx";
import { useMenu } from "./menu-context.ts";
import { TITLES } from "./model.ts";
import { QM } from "./parts.tsx";

function EditItem({ section: x, phone }: { section: Section; phone: boolean }) {
  const { view, actions, drag } = useMenu();
  const title = TITLES[x.id];
  const peers = view.sections.filter((o) => o.column === x.column);
  const idx = peers.findIndex((o) => o.id === x.id);
  const side = phone ? "tab" : "column";
  const arrow = (dir: Direction, fk: string, label: string, disabled: boolean): ReactNode => (
    <button {...QM} className="qm-icon-btn" data-act={`move-${dir}`} data-id={x.id} data-fk={`${fk}-${x.id}`} aria-label={label} disabled={disabled} onClick={() => actions.moveSection(x.id, dir)}>
      <Icon name={dir} />
    </button>
  );
  return (
    <li data-k={`edit-${x.id}`} className={x.visible ? "qm-edit-item" : "qm-edit-item is-hidden"} data-sec={x.id} data-col={String(x.column)}>
      <span className="qm-grip" data-grip={x.id} title="Drag to move" aria-hidden="true" onPointerDown={(e) => drag.gripDown(e, x.id)}>
        <Icon name="grip" />
      </span>
      <span className="qm-edit-name">
        <span className="qm-edit-title">{title}</span>
        <span className="qm-edit-hidden" hidden={x.visible}>
          hidden
        </span>
      </span>
      <span className="qm-edit-ctrls">
        {arrow("left", "ml", `Move ${title} to the ${side} on the left`, x.column <= 1)}
        {arrow("up", "mu", `Move ${title} up`, idx <= 0)}
        {arrow("down", "md", `Move ${title} down`, idx >= peers.length - 1)}
        {arrow("right", "mr", `Move ${title} to the ${side} on the right`, x.column >= 3)}
        <button {...QM} className="qm-switch" role="switch" data-act="toggle-visible" data-id={x.id} data-fk={`vis-${x.id}`} aria-label={`Show ${title}`} aria-checked={x.visible} onClick={() => actions.toggleVisible(x.id)}>
          <span className="qm-switch-knob" aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}

export function EditLayout() {
  const { s, view } = useMenu();
  const phone = view.mode === "phone";
  const hint = [
    phone ? "Move sections with the arrows; the switch shows or hides one." : "Drag a section by its handle, or use the arrows. The switch shows or hides one.",
    s.writable ? "Your arrangement follows you between Orbit and Nebula once you sign in." : "A newer Orbit or Nebula saved this arrangement, so changes here last until you reload."
  ].join(" ");
  const wrapKey = phone ? "edit-cols-stacked" : "edit-cols";
  return (
    <div key="edit-body" data-k="edit-body" className="qm-scroll">
      <p data-k="edit-hint" className="qm-edit-hint">
        {hint}
      </p>
      <div key={wrapKey} data-k={wrapKey} className={phone ? "qm-edit-cols is-stacked" : "qm-edit-cols"}>
        {([1, 2, 3] as const satisfies readonly Column[]).map((c) => {
          const items = view.sections.filter((x) => x.column === c);
          return (
            <div key={`editcol-${c}`} data-k={`editcol-${c}`} className="qm-edit-col">
              <h4 className="qm-group-title">{`${phone ? "Tab" : "Column"} ${c}`}</h4>
              <ul className="qm-edit-list" role="list" data-col={String(c)}>
                {items.length ? (
                  items.map((x) => <EditItem key={`edit-${x.id}`} section={x} phone={phone} />)
                ) : (
                  <li key={`edit-empty-${c}`} data-k={`edit-empty-${c}`} className="qm-edit-empty">
                    Empty
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
