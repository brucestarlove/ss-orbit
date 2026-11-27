// The card's Labels panel: its labels, each with a remove button, and a field
// that adds one (typed, or picked from the board's other labels).

import { useState } from "react";
import type { CSSProperties } from "react";
import { useBoardLabels } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { SectionPanel } from "../ui/Panel.tsx";
import { Typeahead } from "../ui/Typeahead.tsx";
import type { CardActions, CardTicket } from "./detail.ts";

const labelColor = (color: string): CSSProperties => ({ "--label-color": color }) as CSSProperties;

export function LabelsPanel({ ticket, patch }: { ticket: CardTicket; patch: CardActions["patch"] }) {
  const catalog = useBoardLabels();
  const [draft, setDraft] = useState("");
  const names = ticket.labels.map((label) => label.name);
  const candidates = catalog.filter((label) => !names.includes(label.name));

  const add = (): void => {
    const name = draft.trim();
    if (!name) return;
    setDraft("");
    if (names.includes(name)) return;
    void patch({ labels: [...names, name] });
  };

  return (
    <SectionPanel section="labels" title="Labels">
      <div className="settings-row">
        <div className="label-pills-row" data-other-labels="">
          {ticket.labels.map((label) => (
            <span key={label.id} className="label-pill-removable" style={labelColor(label.color)}>
              {label.name}
              <button type="button" className="label-pill-remove" data-variant="icon" data-remove-label={label.name} title="Remove label" aria-label="Remove label" onClick={() => void patch({ labels: names.filter((n) => n !== label.name) })}>
                <CloseIcon />
              </button>
            </span>
          ))}
        </div>
        <div className="label-add-row">
          <div className="label-add-input-wrap">
            <Typeahead
              className="label-add-input meta-inline-input"
              data-label-input=""
              autoComplete="off"
              placeholder="Add label…"
              aria-label="Add label"
              value={draft}
              onChange={setDraft}
              items={candidates}
              match={(label, query) => label.name.toLowerCase().includes(query)}
              renderItem={(label) => (
                <span className="search-hit-main">
                  <span className="typeahead-swatch" style={labelColor(label.color || "var(--muted)")} />
                  <strong>{label.name}</strong>
                </span>
              )}
              valueOf={(label) => label.name}
              keyOf={(label) => label.id}
              emptyText="No matching labels"
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                add();
              }}
            />
          </div>
          <button type="button" className="meta-add-btn detail-action-btn" data-variant="ghost" data-label-add="" onClick={add}>
            Add
          </button>
        </div>
      </div>
    </SectionPanel>
  );
}
