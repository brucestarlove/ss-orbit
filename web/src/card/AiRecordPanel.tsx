// The card's AI Plan / Implementation Record: three long fields, each edited
// in place on a click or Enter and saved on its own. The plan and the work
// summary each link a fuller markdown file, opened in the artifact drawer
// (or, with none linked or one that can't be read, asked for).

import type { KeyboardEvent, MouseEvent } from "react";
import { cleanText } from "../lib/format.ts";
import { useOrbit } from "../orbit/context.tsx";
import type { OrbitApp } from "../orbit/app.ts";
import { useInlineEdit } from "../ui/InlineEdit.tsx";
import { TogglePanel } from "../ui/Panel.tsx";
import { toast } from "../ui/toast.ts";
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

/** Asks for a file's path (Cancel keeps it as it is) and saves it. */
async function askForPath(field: PathField, currentPath: string, label: string, patch: CardActions["patch"]): Promise<void> {
  const answer = window.prompt(`Local markdown/text path for ${label} (example: docs/test.md or ./docs/test.md)`, currentPath || "docs/");
  if (answer === null) return;
  const next = cleanText(answer).trim();
  const body: TicketUpdate = {};
  body[field] = next;
  if (await patch(body)) toast.success(next ? "Artifact path updated" : "Artifact path cleared");
}

async function openOrAsk(app: OrbitApp, ticketId: string, field: PathField, currentPath: string, label: string, patch: CardActions["patch"]): Promise<void> {
  if (!currentPath) {
    await askForPath(field, currentPath, label, patch);
    return;
  }
  if (!(await openArtifact(app, { ticketId, path: currentPath, title: label }))) await askForPath(field, currentPath, label, patch);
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
  return (
    <div className="inline-md-field">
      <div className="inline-md-field-head">
        <span className="inline-md-field-label">{label}</span>
        {artifact ? (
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
              void openOrAsk(app, ticket.id, artifact.field, path, label, patch);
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
