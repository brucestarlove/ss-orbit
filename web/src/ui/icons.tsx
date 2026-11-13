// The small pictures the app draws in more than one place.

import { canonicalTicketType, priorityKeyFor, priorityLabel } from "../lib/format.ts";

export function CloseIcon() {
  return (
    <svg className="ui-icon ui-icon-x" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** Trash bin: archive and delete actions. */
export function TrashIcon({ size }: { size?: number }) {
  return (
    <svg
      className={size ? undefined : "ui-icon ui-icon-trash"}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

export function RestoreIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}

const TYPE_COLOURS = { epic: "#c084fc", feature: "#4ade80", bug: "#f87171", task: "#60a5fa" } as const;

/** A card type's icon, in the type's colour. */
export function TypeIcon({ type }: { type: unknown }) {
  const canonical = canonicalTicketType(type);
  return (
    <svg className="card-type-icon" viewBox="0 0 24 24" style={{ color: TYPE_COLOURS[canonical] }}>
      {canonical === "epic" ? <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" fill="currentColor" /> : null}
      {canonical === "feature" ? <path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2v16z" fill="currentColor" /> : null}
      {canonical === "bug" ? (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </>
      ) : null}
      {canonical === "task" ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M9 12l2 2 4-4" />
        </>
      ) : null}
    </svg>
  );
}

/** The priority pill, shaped like the type pill and coloured per priority. */
export function PriorityPill({ priority }: { priority: unknown }) {
  return (
    <div className="card-priority-id priority-pill" data-variant={priorityKeyFor(priority)}>
      <span className="card-priority-label">{priorityLabel(priority)}</span>
    </div>
  );
}

/** A card's unread mark: a dot for one change, a number for more. */
export function UnreadDot({ count }: { count: number }) {
  if (count <= 0) return null;
  if (count === 1) return <span className="card-unread-dot" role="status" aria-label="1 unread update" />;
  return (
    <span className="card-unread-dot has-count" role="status" aria-label={`${count} unread updates`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
