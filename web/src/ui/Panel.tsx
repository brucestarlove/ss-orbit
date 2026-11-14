// Panels: a bordered card with a tinted header strip and a padded body, the
// look of Settings' sections and the card drawer's. The collapsible one is a
// <details> whose header toggles it. They use the .settings-card classes.

import type { ReactNode } from "react";

interface PanelProps {
  title: string;
  children?: ReactNode;
  className?: string;
  /** Actions beside the title. */
  headExtra?: ReactNode;
  /** Extra attributes for the section (data-*, aria-*). */
  attrs?: Record<string, string>;
}

export function Panel({ title, children, className, headExtra, attrs }: PanelProps) {
  return (
    <section className={className ? `settings-card ${className}` : "settings-card"} {...attrs}>
      <header className="settings-card-head">
        <h3 className="settings-card-title">{title}</h3>
        {headExtra}
      </header>
      <div className="settings-card-body">{children}</div>
    </section>
  );
}

const CLOSED_KEY = (section: string): string => `mab_section_closed:${section}`;

function sectionClosed(section: string): boolean {
  try {
    return localStorage.getItem(CLOSED_KEY(section)) === "1";
  } catch {
    return false;
  }
}

function saveSectionOpen(section: string, open: boolean): void {
  try {
    if (open) localStorage.removeItem(CLOSED_KEY(section));
    else localStorage.setItem(CLOSED_KEY(section), "1");
  } catch {
    // Blocked storage: the section opens again next time.
  }
}

/** A panel that starts open and stays closed, on every card, once someone closes it. `section` names it. */
export function SectionPanel({ section, ...rest }: PanelProps & { section: string }) {
  return <TogglePanel {...rest} open={!sectionClosed(section)} onToggle={(open) => saveSectionOpen(section, open)} />;
}

/** `open` is how it starts; `onToggle` is told each time someone opens or closes it. */
export function TogglePanel({ title, children, className, headExtra, attrs, open: startOpen, onToggle }: PanelProps & { open?: boolean; onToggle?: (open: boolean) => void }) {
  const open = startOpen ?? false;
  return (
    <details
      className={`settings-card settings-card--collapsible${className ? ` ${className}` : ""}`}
      open={open}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
      {...attrs}
    >
      <summary className="settings-card-head">
        <h3 className="settings-card-title">{title}</h3>
        {headExtra}
        <svg className="settings-card-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className="settings-card-body">{children}</div>
    </details>
  );
}
