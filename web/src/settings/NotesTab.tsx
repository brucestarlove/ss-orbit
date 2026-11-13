// Settings > Notes: Notes For You, the board's notes for its people (agents
// never see them), read as text; "Edit notes" or a click on them edits in
// place; a live change to the notes shows once the person leaves the editor.

import { cleanText, escapeHtml, renderPreservedText } from "../lib/format.ts";
import { useCurrentBoard, useOrbit } from "../orbit/context.tsx";
import { EditableTextView, useEditableText } from "../ui/EditableText.tsx";
import { toast } from "../ui/toast.ts";
import { Section } from "./parts.tsx";

const NOTES_PLACEHOLDER = "Reminders for yourself. Agents can't see these notes.";

export function NotesTab() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const notes = board?.project_notes ?? "";
  const boardId = board?.id ?? "";
  const field = useEditableText({
    value: notes,
    fieldName: "project_notes",
    multiline: true,
    ariaLabel: "Edit Notes For You",
    onCommit: async (next) => {
      if (!boardId) return;
      try {
        await app.call(() => app.client.boards.update(boardId, { project_notes: cleanText(next) }));
        await app.load();
        toast.success("Saved");
      } catch {
        // Said in a toast already.
      }
    }
  });
  const hasNotes = Boolean(notes.trim());

  return (
    <div className="settings-sheet">
      <Section id="notesForYou" label="Notes For You">
        <div className="inline-md-field">
          <EditableTextView
            field={field}
            noun="notes"
            has={hasNotes}
            fieldName="project_notes"
            lead={<p className="sheet-lead">Reminders for the people on this board. Agents can't see them.</p>}
            html={hasNotes ? renderPreservedText(notes) : escapeHtml(NOTES_PLACEHOLDER)}
            bodyClassName={`inline-md-field-body preserved-text-body editable-field settings-notes-body${hasNotes ? "" : " is-placeholder"}`}
          />
        </div>
      </Section>
    </div>
  );
}
