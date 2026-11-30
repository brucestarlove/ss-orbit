// The card's AI Plan / Implementation Record: three long fields, each edited
// in place on a click or Enter and saved on its own. The plan and the work
// summary can each link a fuller file, and its button shows only when one is
// linked: a web link (a file in Nebula) opens in a new tab, or through the
// host in the Suite's frame; a markdown file kept with the board opens in the
// artifact drawer.

import type { KeyboardEvent, MouseEvent } from "react";
import { parseNebulaUrl } from "../../../src/core/nebula-link.ts";
import { cleanText } from "../lib/format.ts";
import { useOrbit } from "../orbit/context.tsx";
import { useInlineEdit } from "../ui/InlineEdit.tsx";
import { TogglePanel } from "../ui/Panel.tsx";
import { openArtifact } from "./artifact.ts";
import type { CardActions, CardTicket, TicketUpdate } from "./detail.ts";

const OPEN_KEY = (ticketId: string): string => `mab_ai_plan_open:${ticketId}`;

function savedOpen(ticketId: string): boolean {
  try {
    return localStorage.getItem(OPEN_KEY(ticketId)) === "1";
  } catch {
    return false;
  }
}

function saveOpen(ticketId: string, open: boolean): void {
  try {
    if (open) localStorage.setItem(OPEN_KEY(ticketId), "1");
    else localStorage.removeItem(OPEN_KEY(ticketId));
  } catch {
    // Blocked storage: the panel opens closed next time.
  }
}

type TextField = "ai_plan" | "implementation_summary" | "implementation_updates";
type PathField = "plan_artifact_path" | "implementation_artifact_path";

export function AiRecordPanel({ ticket, patch }: { ticket: CardTicket; patch: CardActions["patch"] }) {
  return (
    <TogglePanel
      title="AI Plan / Implementation Record"
      open={savedOpen(ticket.id)}
      onToggle={(open) => saveOpen(ticket.id, open)}
      attrs={{ "data-ai-plan-toggle": "", "data-ticket-id": ticket.id }}
    >
      <div className="ai-fields-grid">
        <InlineTextField ticket={ticket} field="ai_plan" label="AI Plan" placeholder="What to do: " artifact={{ field: "plan_artifact_path", label: "Open full handoff" }} patch={patch} />
        <InlineTextField ticket={ticket} field="implementation_summary" label="Work Summary" placeholder="What was done: " artifact={{ field: "implementation_artifact_path", label: "Open full report" }} patch={patch} />
        <InlineTextField ticket={ticket} field="implementation_updates" label="Revisions" placeholder="Changes since initial implementation: " patch={patch} />
      </div>
    </TogglePanel>
  );
}

interface InlineTextFieldProps {
  ticket: CardTicket;
  field: TextField;
  label: string;
  placeholder: string;
  artifact?: { field: PathField; label: string };
  patch: CardActions["patch"];
}

/** A long field shown as its text (or a prompt for it), edited in place. */
function InlineTextField({ ticket, field, label, placeholder, artifact, patch }: InlineTextFieldProps) {
  const app = useOrbit();
  const value = ticket[field] || "";
  const edit = useInlineEdit({
    value,
    fieldName: field,
    multiline: true,
    ariaLabel: `Edit ${label}`,
    onCommit: async (next) => {
      const body: TicketUpdate = {};
      body[field] = cleanText(next);
      await patch(body);
    }
  });
  const shown = edit.shown;
  const hasValue = Boolean(shown.trim());
  const path = artifact ? (ticket[artifact.field] || "").trim() : "";
  // A web link opens where it lives; any other text names a file kept with the board.
  const web = path ? parseNebulaUrl(path) : "";
  return (
    <div className="inline-md-field">
      <div className="inline-md-field-head">
        <span className="inline-md-field-label">{label}</span>
        {artifact && web ? (
          <button
            type="button"
            className="detail-action-btn"
            data-variant="ghost"
            data-artifact-field={artifact.field}
            title={web}
            onClick={(event) => {
              event.stopPropagation();
              // In the Suite's frame the host opens it (in its own Nebula when it can); alone, a new tab.
              if (app.host) app.host.open(web);
              else window.open(web, "_blank", "noopener,noreferrer");
            }}
          >
            {artifact.label}
          </button>
        ) : artifact && path ? (
          <button
            type="button"
            className="detail-action-btn"
            data-variant="ghost"
            data-open-artifact={path}
            data-artifact-field={artifact.field}
            data-artifact-ticket-id={ticket.id}
            data-artifact-title={label}
            onClick={(event) => {
              event.stopPropagation();
              void openArtifact(app, { ticketId: ticket.id, path, title: label });
            }}
          >
            {artifact.label}
          </button>
        ) : null}
      </div>
      {edit.editor ?? (
        <div
          className={`inline-md-field-body preserved-text-body editable-field ${hasValue ? "" : "is-placeholder"}`}
          data-edit-field={field}
          tabIndex={0}
          title="Click to edit"
          role="button"
          aria-label={`Edit ${label}`}
          onClick={(event: MouseEvent<HTMLElement>) => {
            event.preventDefault();
            edit.start(event);
          }}
          onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            edit.start(event);
          }}
        >
          {hasValue ? cleanText(shown) : placeholder}
        </div>
      )}
    </div>
  );
}
