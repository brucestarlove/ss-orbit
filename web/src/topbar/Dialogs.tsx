// The two dialogs over the board: the welcome (the browser edition's first
// screen, each time it opens) and Help & About. Both are native <dialog>s
// shown as modals, so Escape and the focus trap are the browser's; a press
// on the backdrop or a close button closes them.

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { edition, version } from "../config.ts";
import { useOrbit, useUi } from "../orbit/context.tsx";

function Modal({ id, labelledBy, open, onClose, className, children }: { id: string; labelledBy: string; open: boolean; onClose: () => void; className?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      el.querySelector<HTMLElement>("[data-modal-initial-focus]")?.focus({ preventScroll: true });
    } else if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      id={id}
      className={`orbit-dialog${className ? ` ${className}` : ""}`}
      aria-labelledby={labelledBy}
      onClose={onClose}
      onClick={(event) => {
        // The dialog element itself is the backdrop, outside its inner box.
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      {children}
    </dialog>
  );
}

export function Dialogs() {
  return (
    <>
      {edition === "preview" ? <WelcomeDialog /> : null}
      <HelpDialog />
    </>
  );
}

function WelcomeDialog() {
  const [open, setOpen] = useState(true);
  return (
    <Modal id="welcomeDialog" labelledBy="welcomeDialogTitle" open={open} onClose={() => setOpen(false)}>
      <div className="welcome-dialog-inner">
        <div className="welcome-dialog-head">
          <img className="welcome-dialog-logo" src="./orbits-logo.png" alt="" aria-hidden="true" />
          <span className="welcome-dialog-edition-pill">Preview Edition</span>
        </div>
        <div className="welcome-dialog-body">
          <h2 id="welcomeDialogTitle" className="welcome-dialog-title">
            No-AI Browser Preview
          </h2>
          <p className="welcome-dialog-lede">
            You're using the local, browser-only preview of <strong>Orbit</strong>, a developer-first kanban board built for teams working alongside AI agents.
          </p>
          <ul className="welcome-dialog-notices">
            <li>
              <span className="welcome-dialog-notice-label">No AI</span>
              Boards are stored in your browser only. AI features, MCP server, and server-side sync require the full install.
            </li>
            <li>
              <span className="welcome-dialog-notice-label">Download</span>
              Get the full app at{" "}
              <a className="welcome-dialog-link" href="https://orbit.starscape.app/install">
                orbit.starscape.app/install
              </a>
            </li>
            <li>
              <span className="welcome-dialog-notice-label">Coming soon</span>
              Paid cloud hosting for teams, with nothing to install.
            </li>
          </ul>
        </div>
        <footer className="welcome-dialog-footer">
          <button type="button" className="welcome-dialog-cta" data-modal-initial-focus onClick={() => setOpen(false)}>
            Get started
          </button>
        </footer>
      </div>
    </Modal>
  );
}

function HelpDialog() {
  const app = useOrbit();
  const open = useUi((s) => s.helpOpen);
  const close = (): void => app.ui.setState({ helpOpen: false });
  return (
    <Modal id="helpDialog" labelledBy="helpDialogTitle" open={open} onClose={close}>
      <div className="welcome-dialog-inner help-dialog-inner">
        <div className="welcome-dialog-head">
          <img className="welcome-dialog-logo" src="./orbits-logo.png" alt="" aria-hidden="true" />
          <span className="welcome-dialog-edition-pill" id="helpDialogVersion">
            {version ? `v${version}` : "Orbit"}
          </span>
          <button type="button" className="help-dialog-close" aria-label="Close" onClick={close}>
            <svg className="ui-icon ui-icon-x" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="welcome-dialog-body">
          <h2 id="helpDialogTitle" className="welcome-dialog-title">
            Starscape Orbit
          </h2>
          <p className="welcome-dialog-lede">A kanban board for you and your AI agents. You plan here; your agents take cards from the same board and hand them back for review.</p>
          <section className="help-dialog-section" aria-label="Getting started">
            <h3 className="help-dialog-heading">Getting started</h3>
            <ol className="help-dialog-steps">
              <li className="help-dialog-step">
                <span className="help-dialog-step__index">01</span>
                <div>
                  <h4>Create a board</h4>
                  <p>
                    Use the <strong>Board</strong> menu, then <strong>New</strong>, and give it a name.
                  </p>
                </div>
              </li>
              <li className="help-dialog-step">
                <span className="help-dialog-step__index">02</span>
                <div>
                  <h4>Add cards, and stage some for agents</h4>
                  <p>
                    Capture work with <strong>New Card</strong>. <strong>AI Ready</strong> holds work an agent may take: a card with a goal and a &ldquo;done when&rdquo;.
                  </p>
                </div>
              </li>
              <li className="help-dialog-step">
                <span className="help-dialog-step__index">03</span>
                <div>
                  <h4>Connect your agents</h4>
                  <p>Tell your agents once, and they work from the board after that.</p>
                  <button
                    type="button"
                    className="help-dialog-connect"
                    data-variant="secondary"
                    onClick={(event) => {
                      event.stopPropagation();
                      void app.openConnectAgents();
                    }}
                  >
                    Connect your agents
                  </button>
                </div>
              </li>
            </ol>
          </section>
          <section className="help-dialog-section" aria-label="Links">
            <h3 className="help-dialog-heading">Links</h3>
            <ul className="help-dialog-links">
              <li>
                <a className="welcome-dialog-link" href="https://orbit.starscape.app" target="_blank" rel="noopener">
                  Documentation
                </a>
              </li>
              <li>
                <a className="welcome-dialog-link" href="https://orbit.starscape.app/support" target="_blank" rel="noopener">
                  Support / Tip
                </a>
              </li>
              {/* The site's edition runs on Starscape's address, so Starscape's privacy page covers it. */}
              {edition === "preview" ? (
                <li>
                  <a className="welcome-dialog-link" href="https://starscape.biz/privacy/#apps" target="_blank" rel="noopener">
                    Privacy
                  </a>
                </li>
              ) : null}
            </ul>
          </section>
        </div>
        <footer className="welcome-dialog-footer">
          <button type="button" className="welcome-dialog-cta" onClick={close}>
            Got it
          </button>
        </footer>
      </div>
    </Modal>
  );
}
