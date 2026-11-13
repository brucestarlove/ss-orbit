// Settings > Lanes: the priority switch, then each lane (move it left or
// right, rename it, make it where new cards land, delete it) and a form to
// add one. A lane's name being typed is its row's own draft: a live change
// to the lanes shows once the person leaves the field.

import { useRef, useState } from "react";
import type { SubmitEvent } from "react";
import type { State } from "../../../src/core/model.ts";
import { useBoardStates, useBoardTickets, useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { toast } from "../ui/toast.ts";
import { CheckRow, Section } from "./parts.tsx";

// In Progress and Review are core kanban lanes, undeletable regardless of
// AI. AI Ready is only locked while AI is enabled; disabling AI hides it from
// the board without moving its cards.
const CORE_LANE_ROLES = new Set(["in_progress", "review"]);

/**
 * Why a lane can't be deleted, or null when it can: it has cards (they'd be
 * orphaned), it's where new cards land (a board keeps exactly one), it's a
 * core kanban lane, or it's AI Ready while AI is on.
 */
function deleteBlock(lane: State, count: number, aiEnabled: boolean): string | null {
  if (count > 0) return `Can't delete: ${count} card${count === 1 ? "" : "s"} in this lane`;
  if (lane.is_default) return "Can't delete: new cards land here (choose another lane for them first)";
  if (lane.role && CORE_LANE_ROLES.has(lane.role)) return "Can't delete: a core kanban lane";
  if (aiEnabled && lane.role === "ai_ready") return "Can't delete: agents need it while AI is on";
  return null;
}

export function LanesTab() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const lanes = useBoardStates();
  const tickets = useBoardTickets();
  const showPriority = useUi((s) => s.showPriority);
  // The lane just chosen for new cards, shown as chosen until the board reads it back.
  const [pendingDefault, setPendingDefault] = useState<string | null>(null);
  const aiEnabled = board?.ai_enabled !== 0;
  const counts = new Map<string, number>();
  for (const ticket of tickets) counts.set(ticket.state_id, (counts.get(ticket.state_id) ?? 0) + 1);
  const defaultId = pendingDefault ?? lanes.find((lane) => lane.is_default)?.id ?? "";

  const updateLane = async (lane: State, name: string, isDefault: boolean): Promise<void> => {
    await app.call(() => app.client.states.update(lane.id, { name, is_default: isDefault }, app.hint()));
    await app.load();
  };

  const rename = async (lane: State, name: string): Promise<void> => {
    await updateLane(lane, name, lane.id === defaultId);
    toast.success("Lane updated");
  };

  // Radio-style: one lane is always the default. Pressing the current default
  // does nothing; to move it, press another lane. New cards always have
  // somewhere to land.
  const makeDefault = (lane: State, name: string): void => {
    if (lane.id === defaultId) return;
    setPendingDefault(lane.id);
    updateLane(lane, name, true).then(
      () => toast.success("Default lane updated"),
      () => undefined
    ).finally(() => setPendingDefault(null));
  };

  const move = (lane: State, step: -1 | 1): void => {
    if (!board) return;
    const ids = lanes.map((l) => l.id);
    const index = ids.indexOf(lane.id);
    const swapWith = index + step;
    const other = ids[swapWith];
    if (index < 0 || other === undefined) return;
    ids[swapWith] = lane.id;
    ids[index] = other;
    void (async () => {
      await app.call(() => app.client.states.reorder(board.id, { state_ids: ids }));
      await app.load();
      toast.success("Lanes reordered");
    })().catch(() => undefined);
  };

  const remove = (lane: State): void => {
    void (async () => {
      await app.call(() => app.client.states.remove(lane.id, app.hint()));
      await app.load();
      toast.success("Lane deleted");
    })().catch(() => undefined);
  };

  const create = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!board) return;
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    void (async () => {
      await app.call(() => app.client.states.create(board.id, { name }));
      form.reset();
      await app.load();
      toast.success("Lane added");
    })().catch(() => undefined);
  };

  return (
    <div className="settings-sheet">
      <Section id="cardPriority" label="Priority on cards">
        <CheckRow id="showPriorityToggle" withFor checked={showPriority} onChange={(event) => app.setShowPriority(event.currentTarget.checked)} title="Show priority label on cards" />
      </Section>
      <Section id="boardLanes" title="Lanes" lead="Rename, reorder, add or remove lanes, and choose where new cards land.">
        <div className="lane-list">
          {lanes.map((lane, index) => (
            <LaneRow
              key={lane.id}
              lane={lane}
              first={index === 0}
              last={index === lanes.length - 1}
              isDefault={lane.id === defaultId}
              deleteBlocked={deleteBlock({ ...lane, is_default: lane.id === defaultId ? 1 : 0 }, counts.get(lane.id) ?? 0, aiEnabled)}
              onMove={(step) => move(lane, step)}
              onRename={(name) => rename(lane, name)}
              onMakeDefault={(name) => makeDefault(lane, name)}
              onDelete={() => remove(lane)}
            />
          ))}
        </div>
        <form id="laneCreateForm" className="lane-create-form" onSubmit={create}>
          <input name="name" placeholder="New lane name..." aria-label="New lane name" required />
          <button type="submit" data-variant="primary">
            Add lane
          </button>
        </form>
      </Section>
    </div>
  );
}

interface LaneRowProps {
  lane: State;
  first: boolean;
  last: boolean;
  isDefault: boolean;
  deleteBlocked: string | null;
  onMove: (step: -1 | 1) => void;
  onRename: (name: string) => Promise<void>;
  onMakeDefault: (name: string) => void;
  onDelete: () => void;
}

function LaneRow({ lane, first, last, isDefault, deleteBlocked, onMove, onRename, onMakeDefault, onDelete }: LaneRowProps) {
  // What the person is typing; null shows the lane's saved name.
  const [draft, setDraft] = useState<string | null>(null);
  // The name being saved, so Enter and the blur after it save once.
  const saving = useRef<string | null>(null);
  const isAiReady = lane.role === "ai_ready";

  // A text field's change: on Enter, or on leaving it with its text changed.
  const commit = (): void => {
    if (draft === null || draft === saving.current) return;
    if (draft === lane.name) {
      setDraft(null);
      return;
    }
    const name = draft;
    saving.current = name;
    onRename(name)
      .catch(() => undefined)
      .finally(() => {
        saving.current = null;
        setDraft((now) => (now === name ? null : now));
      });
  };

  return (
    <div className={`lane-row${isAiReady ? " lane-row--locked" : ""}`} data-lane-id={lane.id}>
      <button type="button" data-variant="ghost" className="settings-lane-icon-btn" data-lane-action="up" disabled={first} title="Move lane left" aria-label="Move lane left" onClick={() => onMove(-1)}>
        ↑
      </button>
      <button type="button" data-variant="ghost" className="settings-lane-icon-btn" data-lane-action="down" disabled={last} title="Move lane right" aria-label="Move lane right" onClick={() => onMove(1)}>
        ↓
      </button>
      <input
        name="name"
        value={draft ?? lane.name}
        aria-label="Lane name"
        readOnly={isAiReady}
        title={isAiReady ? "The AI Ready lane keeps its name. Turn AI off to hide it." : undefined}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
      <button
        type="button"
        data-variant={isDefault ? "secondary" : "ghost"}
        className={`settings-lane-new-toggle${isDefault ? " is-on" : ""}`}
        data-lane-action="toggle-default"
        aria-pressed={isDefault}
        title={isDefault ? "New cards land here. Click another lane to move it." : "Make this the default lane for new cards"}
        aria-label="Default lane for new cards"
        onClick={() => onMakeDefault(draft ?? lane.name)}
      >
        <span className="lane-new-sun" aria-hidden="true" />
        <span className="lane-new-label">New cards</span>
      </button>
      <button type="button" data-variant="ghost" className="settings-lane-delete-btn danger-button" data-lane-action="delete" disabled={deleteBlocked !== null} title={deleteBlocked ?? "Delete lane"} aria-label="Delete lane" onClick={onDelete}>
        <CloseIcon />
      </button>
    </div>
  );
}
