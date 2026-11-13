// Settings > Journal: the board's decisions and lessons, which agents read
// as its memory. A struck entry stays listed here and leaves agents' context;
// Strike and Restore move it, and a struck entry can be deleted for good after
// one inline question (only a person deletes; an agent can only strike). The
// form adds an entry.

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, SubmitEvent } from "react";
import type { BoardEntry } from "../../../src/core/model.ts";
import { formatDate } from "../lib/format.ts";
import { useBoard, useCurrentBoard, useOrbit } from "../orbit/context.tsx";
import { toast } from "../ui/toast.ts";
import { Section } from "./parts.tsx";
import { useShallow } from "zustand/shallow";

export function JournalTab() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const entries = useBoard(useShallow((s) => (s.data?.board_entries ?? []).filter((entry) => entry.board_id === s.boardId)));
  const aiEnabled = board?.ai_enabled !== 0;

  const toggleStruck = (entry: BoardEntry): void => {
    const struck = Boolean(entry.struck_at);
    void (async () => {
      await app.call(() => app.client.entries.update(entry.id, { struck: !struck }, app.hint()));
      await app.load();
      toast.info(struck ? "Project entry restored" : "Project entry struck");
    })().catch(() => undefined);
  };

  const remove = (entry: BoardEntry): void => {
    void (async () => {
      await app.call(() => app.client.entries.remove(entry.id, app.hint()));
      await app.load();
      toast.success("Project entry deleted");
    })().catch(() => undefined);
  };

  const add = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!board) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form).entries());
    void (async () => {
      await app.call(() => app.client.entries.create(board.id, fields));
      form.reset();
      await app.load();
      toast.success("Project entry added");
    })().catch(() => undefined);
  };

  return (
    <div className="settings-sheet">
      <Section id="journalEntries" title="Journal" lead={aiEnabled ? "Decisions to follow and lessons to apply: agents read them as this board's memory. A struck entry stays here and leaves their context." : undefined}>
        <div className="sheet-entries">{entries.length ? entries.map((entry) => <Entry key={entry.id} entry={entry} aiEnabled={aiEnabled} onToggleStruck={() => toggleStruck(entry)} onDelete={() => remove(entry)} />) : <p className="sheet-note">No entries yet.</p>}</div>
      </Section>
      <Section id="journalAdd" title="Add an entry">
        <form id="projectEntryForm" className="sheet-form" onSubmit={add}>
          <label className="control-field">
            <span className="control-field-label">Type</span>
            <select name="type" className="select-chevron-field" defaultValue="decision">
              <option value="decision">Decision</option>
              <option value="lesson">Lesson</option>
            </select>
          </label>
          <label className="control-field">
            <span className="control-field-label">Title</span>
            <input name="title" placeholder="Entry title..." required />
          </label>
          <label className="control-field">
            <span className="control-field-label">What to do</span>
            <textarea name="body" rows={3} placeholder="Decision rationale or lesson: do X instead of Y when working with Z." required />
          </label>
          <div className="sheet-actions">
            <button type="submit" data-variant="primary">
              Add entry
            </button>
          </div>
        </form>
      </Section>
    </div>
  );
}

interface EntryProps {
  entry: BoardEntry;
  aiEnabled: boolean;
  onToggleStruck: () => void;
  onDelete: () => void;
}

/** Where a struck entry's Delete is: asking, or back after a Cancel (focus returns to Delete). */
type DeleteStep = "idle" | "asking" | "cancelled";

function Entry({ entry, aiEnabled, onToggleStruck, onDelete }: EntryProps) {
  const isStruck = Boolean(entry.struck_at);
  const showStruckState = aiEnabled && isStruck;
  const [step, setStep] = useState<DeleteStep>("idle");
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  // The question takes focus on its safe answer; a Cancel gives it back to Delete.
  useEffect(() => {
    if (step === "asking") cancelButton.current?.focus();
    else if (step === "cancelled") deleteButton.current?.focus();
  }, [step]);
  const asking = step === "asking" && showStruckState;
  const questionId = `entryDeleteQuestion-${entry.id}`;
  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape") return;
    // Escape answers the question only, not the drawer around it.
    event.preventDefault();
    event.stopPropagation();
    setStep("cancelled");
  };
  return (
    <div className={`comment project-entry ${entry.type}${showStruckState ? " is-struck" : ""}`}>
      <div className="comment-head">
        <div className="comment-head-main">
          <div className="comment-head-title">
            <span className={`entry-type-pill ${entry.type}`}>{entry.type}</span>
            <strong className="entry-title">{entry.title}</strong>
          </div>
          {showStruckState ? <span className="project-entry-status">Excluded from agent context</span> : null}
        </div>
      </div>
      <div className="comment-body">{entry.body}</div>
      <div className="comment-footer">
        <span className="comment-footer-meta">
          {entry.created_by} · {formatDate(entry.created_at)}
        </span>
        {asking ? (
          <div className="project-entry-actions project-entry-confirm" role="group" aria-labelledby={questionId} onKeyDown={keyDown}>
            <span className="project-entry-question" id={questionId}>
              Delete this entry for good?
            </span>
            <button type="button" data-variant="ghost" className="project-entry-delete detail-action-btn" data-entry-action="confirm-delete" data-entry-id={entry.id} onClick={onDelete}>
              Delete entry
            </button>
            <button ref={cancelButton} type="button" data-variant="ghost" className="detail-action-btn" data-entry-action="cancel-delete" onClick={() => setStep("cancelled")}>
              Cancel
            </button>
          </div>
        ) : aiEnabled ? (
          <div className="project-entry-actions">
            {isStruck ? (
              <button ref={deleteButton} type="button" data-variant="ghost" className="project-entry-delete detail-action-btn" data-entry-action="delete" data-entry-id={entry.id} onClick={() => setStep("asking")}>
                Delete
              </button>
            ) : null}
            <button type="button" data-variant="ghost" className="project-entry-strike detail-action-btn" data-entry-action="toggle-struck" data-entry-id={entry.id} data-struck={isStruck ? "true" : "false"} aria-pressed={isStruck} onClick={onToggleStruck}>
              {isStruck ? "Restore" : "Strike"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
