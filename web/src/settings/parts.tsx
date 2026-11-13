// Small pieces Settings' tabs share. Each tab is one flat sheet: sections with
// a plain heading and space between them, no frames. Code is the one thing in
// a panel, with a quiet Copy in its corner; extras fold under a disclosure; an
// on/off that governs a section is a switch at the right of its heading.

import type { ChangeEvent, KeyboardEvent, ReactNode } from "react";

interface SectionProps {
  /** Names the section and its heading's id. */
  id: string;
  /** The heading; a tab with one section needs none, since the tab names it. */
  title?: string;
  /** The section's name for a screen reader when it has no heading. */
  label?: string;
  /** Destructive sections: the heading in the danger colour. */
  danger?: boolean;
  /** A control at the right of the heading's line (the switch that governs the section). */
  aside?: ReactNode;
  /** The line of words under the heading. */
  lead?: ReactNode;
  children?: ReactNode;
}

/** One section of a sheet: a heading in the card drawer's voice, a line of words, then its controls. */
export function Section({ id, title, label, danger, aside, lead, children }: SectionProps) {
  const headingId = `${id}Heading`;
  const heading = title ? (
    <h3 className={danger ? "sheet-heading sheet-heading--danger" : "sheet-heading"} id={headingId}>
      {title}
    </h3>
  ) : null;
  return (
    <section className={danger ? "sheet-section sheet-section--danger" : "sheet-section"} id={id} aria-labelledby={title ? headingId : undefined} aria-label={title ? undefined : label}>
      {aside ? (
        <div className="sheet-heading-line">
          {heading}
          {aside}
        </div>
      ) : (
        heading
      )}
      {lead ? <p className="sheet-lead">{lead}</p> : null}
      {children}
    </section>
  );
}

interface CodeBlockProps {
  text: string;
  /** What Copy copies, for a screen reader: "the sentence". */
  what: string;
  onCopy: () => void;
  /** Attributes for the Copy button (data-copy-connect) and the code. */
  copyAttrs?: Record<string, string>;
  codeAttrs?: Record<string, string>;
  /** A link beside Copy (an app's "Add to" link). */
  extra?: ReactNode;
}

/** Code in an inset panel, with a quiet Copy word in its corner. */
export function CodeBlock({ text, what, onCopy, copyAttrs, codeAttrs, extra }: CodeBlockProps) {
  return (
    <div className="sheet-code">
      <pre>
        <code {...codeAttrs}>{text}</code>
      </pre>
      <div className="sheet-code-actions">
        {extra}
        <button type="button" data-variant="ghost" data-no-arc="" className="sheet-quiet-button" onClick={onCopy} {...copyAttrs}>
          Copy<span className="sheet-hidden"> {what}</span>
        </button>
      </div>
    </div>
  );
}

/** Secondary detail, folded under a quiet disclosure. */
export function More({ title, open, children }: { title: ReactNode; open?: boolean; children?: ReactNode }) {
  return (
    <details className="sheet-more" open={open}>
      <summary>{title}</summary>
      <div className="sheet-more-body">{children}</div>
    </details>
  );
}

/** ss-ui's switch, its state (On or Off) beside it; the input takes its name from `labelledBy`. */
export function Switch({ id, checked, labelledBy, onChange }: { id: string; checked: boolean; labelledBy: string; onChange: (event: ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <label className="switch sheet-switch" htmlFor={id}>
      <span className="sheet-switch-state" aria-hidden="true">
        {checked ? "On" : "Off"}
      </span>
      <input type="checkbox" role="switch" id={id} checked={checked} aria-labelledby={labelledBy} onChange={onChange} />
      <span className="switch-track" aria-hidden="true" />
    </label>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  labelId: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A segmented control in ss-ui's markup, as a radio group: one Tab stop, arrow keys move the choice. */
export function Segmented<T extends string>({ label, labelId, options, value, onChange }: SegmentedProps<T>) {
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const at = options.findIndex((option) => option.value === value);
    const index = (at + step + options.length) % options.length;
    const next = options[index];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[index]?.focus();
  };
  return (
    <div className="sheet-choice">
      <span className="sheet-choice-label" id={labelId}>
        {label}
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={labelId} onKeyDown={move}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            data-variant="ghost"
            data-no-arc=""
            className="segmented-option"
            role="radio"
            aria-checked={option.value === value}
            tabIndex={option.value === value ? 0 : -1}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface CheckRowProps {
  id: string;
  /** Names the box for its label's `for`, as the rows that had one do. */
  withFor?: boolean;
  checked?: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  title: string;
  description?: ReactNode;
}

/** A check box styled as Orbit's (.orbit-check), with its title and an optional line under it. */
export function CheckRow({ id, withFor: labelled, checked, onChange, title, description }: CheckRowProps) {
  const withFor = labelled ?? false;
  return (
    <label className="orbit-check settings-toggle" htmlFor={withFor ? id : undefined}>
      <input type="checkbox" id={id} checked={checked} onChange={onChange} />
      <span className="orbit-check-box" aria-hidden="true">
        <svg viewBox="0 0 16 16" className="orbit-check-tick">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      </span>
      <span className="settings-toggle-text">
        <span className="settings-row-title">{title}</span>
        {description ? <span className="description">{description}</span> : null}
      </span>
    </label>
  );
}

/** Puts text on the clipboard; where the Clipboard API is missing, through a hidden text area. */
export async function copyText(value: string): Promise<void> {
  // The Clipboard API is missing on pages that aren't a secure context.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textArea = document.createElement("textarea");
  textArea.value = value;
  textArea.setAttribute("readonly", "");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.append(textArea);
  textArea.select();
  // The only way to copy without the Clipboard API.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  document.execCommand("copy");
  textArea.remove();
}
