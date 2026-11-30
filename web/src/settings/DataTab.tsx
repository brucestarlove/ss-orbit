// Settings > Data: the version and updates, the board's name, its snapshot
// (export, and import as a new board), then the two danger sections:
// replacing it from a snapshot, and deleting it. Replacing and deleting each
// wait for the board's slug to be typed back.

import { useState } from "react";
import type { ChangeEvent, SubmitEvent, ReactNode } from "react";
import type { ImportResult } from "../../../src/core/snapshots.ts";
import type { Board } from "../../../src/core/model.ts";
import { edition } from "../config.ts";
import { backUpAllBoards, importNotes } from "../lib/board-export.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { useOrbit } from "../orbit/context.tsx";
import { downloadJson, toast } from "../ui/toast.ts";
import { CheckRow, CodeBlock, More, Section, copyText } from "./parts.tsx";
import { fetchVersionInfo, useVersionInfo } from "./update-check.ts";

/** A chosen file's snapshot: an Orbit snapshot or a Trello board export, as JSON. */
function parseImportSnapshotText(text: string): unknown {
  if (text.trimStart().startsWith("<")) {
    throw new Error("That file looks like an HTML page instead of JSON. In Trello, use Export JSON/download the board JSON, not Save Page As.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(error instanceof Error && error.message ? error.message : "invalid JSON");
  }
}

/** A failure's own words, or `fallback` when it has none. */
function messageOr(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** " (12 cards)" when the import counted its cards. */
function cardCount(result: ImportResult): string {
  const tickets = Number(result.imported_counts.tickets);
  return Number.isFinite(tickets) ? ` (${tickets} cards)` : "";
}

async function exportSnapshot(app: OrbitApp, board: Board, includeAttachments: boolean): Promise<void> {
  const snapshot = await app.call(() => app.client.boards.export(board.id, includeAttachments ? { include_attachments: true } : undefined));
  downloadJson(includeAttachments ? `${board.slug}.with-images.orbit.json` : `${board.slug}.orbit.json`, snapshot);
}

/** Imports a file as a new board and goes to it. */
async function importAsNewBoard(app: OrbitApp, board: Board, file: File): Promise<void> {
  const snapshot = parseImportSnapshotText(await file.text());
  const result = await app.client.boards.import({ snapshot, create_new: true, board_id: board.id });
  app.board.setState({ boardId: result.imported_board_id, boardSlug: result.imported_board_slug });
  await app.load();
  await app.navigate({ boardId: result.imported_board_id, view: "board" });
  toast.success(`${result.source_format === "trello-board-export" ? `Trello board imported as new board${cardCount(result)}` : "Board imported as new board"}${importNotes([result])}`);
}

/** Replaces this board from a file. */
async function replaceBoard(app: OrbitApp, board: Board, file: File): Promise<void> {
  const snapshot = parseImportSnapshotText(await file.text());
  const result = await app.client.boards.import({ snapshot, replace_existing: true, board_id: board.id });
  await app.load();
  toast.success(`${result.source_format === "trello-board-export" ? `Trello board replaced from Trello import${cardCount(result)}` : "Board replaced from snapshot"}${importNotes([result])}`);
}

export function DataTab({ board }: { board: Board }) {
  const app = useOrbit();
  const [includeImages, setIncludeImages] = useState(false);
  const exportNow = (): Promise<void> => exportSnapshot(app, board, includeImages);

  const importAsNew = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    importAsNewBoard(app, board, file)
      .catch((error: unknown) => toast.error(`Import failed: ${messageOr(error, "invalid JSON")}`))
      .finally(() => {
        input.value = "";
      });
  };

  return (
    <div className="settings-sheet">
      <UpdateSection />

      <BoardRename board={board} />

      <Section id="boardSnapshot" title="Snapshot" lead="Saves this board as a file, or brings one in as a new board, leaving this one as it is. Import takes an Orbit snapshot or a Trello board's JSON export.">
        <CheckRow id="exportProjectImages" checked={includeImages} onChange={(event) => setIncludeImages(event.currentTarget.checked)} title="Include attached images" />
        <div className="sheet-actions">
          <button type="button" data-variant="primary" id="exportProject" onClick={() => void exportNow().catch(() => undefined)}>
            Export
          </button>
          <ImportButton id="importSnapshotAsNew" label="Import as new board" onFile={importAsNew} />
        </div>
      </Section>

      <ReplaceBoard board={board} />

      <DeleteBoard key={board.id} board={board} exportNow={exportNow} />
    </div>
  );
}

/** A file input, hidden, and the button that opens it. */
function ImportButton({ id, label, onFile, disabled: off, danger: red }: { id: string; label: string; onFile: (event: ChangeEvent<HTMLInputElement>) => void; disabled?: boolean; danger?: boolean }) {
  const disabled = off ?? false;
  const danger = red ?? false;
  return (
    <>
      <input type="file" id={`${id}File`} className="import-file-input" accept=".orbit.json,.json,application/json" disabled={disabled} onChange={onFile} />
      <button
        type="button"
        data-variant="primary"
        data-arc={danger ? "danger" : undefined}
        id={`${id}Button`}
        disabled={disabled}
        onClick={(event) => {
          const input = event.currentTarget.previousElementSibling;
          if (input instanceof HTMLInputElement && !input.disabled) input.click();
        }}
      >
        {label}
      </button>
    </>
  );
}

/** Where this board is kept, in words: this browser, this computer, or the server by its name. */
function keptWhere(hostname: string): string {
  if (edition === "preview") return "Kept in this browser.";
  const loopback = hostname === "" || hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "[::1]" || hostname === "::1" || /^127(\.\d{1,3}){3}$/.test(hostname);
  return loopback ? "Kept on this computer." : `Kept on ${hostname}.`;
}

function BoardRename({ board }: { board: Board }) {
  const app = useOrbit();
  // What the person typed; null shows the board's name as Orbit has it.
  const [draft, setDraft] = useState<string | null>(null);

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const nextName = (draft ?? board.name).trim();
    if (!nextName || nextName === board.name) return;
    void (async () => {
      await app.call(() => app.client.boards.update(board.id, { name: nextName }));
      setDraft(null);
      await app.load();
      toast.success(`Renamed board to ${nextName}. Canonical slug unchanged: ${board.slug}`);
    })().catch(() => undefined);
  };

  return (
    <Section
      id="boardName"
      title="Board name"
      lead={
        <>
          Changes the name people see. The address keeps <strong>{board.slug}</strong>, so links to this board keep working.
        </>
      }
    >
      <form id="boardRenameForm" className="sheet-inline-form" onSubmit={submit}>
        <label className="control-field">
          <span className="control-field-label">Display name</span>
          <input name="name" value={draft ?? board.name} maxLength={120} required onChange={(event) => setDraft(event.currentTarget.value)} />
        </label>
        <button type="submit" data-variant="primary">
          Rename board
        </button>
      </form>
      <p className="sheet-note" id="boardKeptWhere">
        {keptWhere(location.hostname)}
      </p>
    </Section>
  );
}

function ReplaceBoard({ board }: { board: Board }) {
  const app = useOrbit();
  const [typed, setTyped] = useState("");
  const confirmed = typed.trim() === board.slug;

  const replace = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (!confirmed) {
      toast.error("Type the board slug before replacing this board.");
      input.value = "";
      return;
    }
    replaceBoard(app, board, file)
      .catch((error: unknown) => toast.error(`Import failed: ${messageOr(error, "invalid JSON")}`))
      .finally(() => {
        input.value = "";
      });
  };

  return (
    <Section
      id="replaceBoard"
      title="Replace this board"
      danger
      lead={
        <>
          Replaces everything on this board with a snapshot or a Trello export. Orbit backs it up first, as before any import. Type <strong>{board.slug}</strong> to turn this on.
        </>
      }
    >
      <div className="sheet-inline-form">
        <label className="control-field">
          <span className="control-field-label">Board slug</span>
          <input id="replaceImportConfirmInput" autoComplete="off" spellCheck={false} placeholder={board.slug} value={typed} onChange={(event) => setTyped(event.currentTarget.value)} />
        </label>
        <ImportButton id="replaceCurrentBoardImport" label="Replace this board…" onFile={replace} disabled={!confirmed} danger />
      </div>
    </Section>
  );
}

type DeleteStep = { step: "idle" } | { step: "choice" } | { step: "confirm"; exported: boolean };

function DeleteBoard({ board, exportNow }: { board: Board; exportNow: () => Promise<void> }) {
  const app = useOrbit();
  const [state, setState] = useState<DeleteStep>({ step: "idle" });
  const [typed, setTyped] = useState("");
  const cancel = (): void => {
    setState({ step: "idle" });
    setTyped("");
  };

  const remove = (): void => {
    void (async () => {
      await app.call(() => app.client.boards.remove(board.id, { confirm_slug: board.slug, delete_files: true }));
      // The deleted board is gone: read whichever board Orbit opens now.
      app.board.setState({ boardId: "", boardSlug: "" });
      await app.load();
      toast.success(`Deleted board: ${board.name}`);
      await app.navigate({ boardId: app.board.getState().boardId, view: "board" }, { replace: true });
    })().catch(() => undefined);
  };

  const lead = "Removes this board from Orbit. Without an exported snapshot, it can't be undone.";

  if (state.step === "choice") {
    return (
      <Section id="deleteBoard" title="Delete this board" danger lead={lead}>
        <p className="sheet-lead">Export a snapshot first if you may need this board again.</p>
        <div className="sheet-actions">
          <button
            type="button"
            data-variant="primary"
            id="deleteBoardExportFirst"
            onClick={() =>
              void exportNow().then(
                () => setState({ step: "confirm", exported: true }),
                () => undefined
              )
            }
          >
            Export first
          </button>
          <button type="button" data-variant="primary" data-arc="danger" id="deleteBoardSkipExport" onClick={() => setState({ step: "confirm", exported: false })}>
            Delete without exporting
          </button>
          <button type="button" data-variant="ghost" id="deleteBoardCancel" onClick={cancel}>
            Cancel
          </button>
        </div>
      </Section>
    );
  }

  if (state.step === "confirm") {
    return (
      <Section id="deleteBoard" title="Delete this board" danger lead={lead}>
        <p className="sheet-lead">
          {state.exported ? "Snapshot exported. " : ""}Type <strong>{board.slug}</strong> to delete this board for good.
        </p>
        <div className="sheet-inline-form">
          <label className="control-field">
            <span className="control-field-label">Board slug</span>
            <input id="deleteBoardConfirmInput" autoComplete="off" spellCheck={false} placeholder={board.slug} autoFocus value={typed} onChange={(event) => setTyped(event.currentTarget.value)} />
          </label>
          <button type="button" data-variant="primary" data-arc="danger" id="deleteBoardConfirm" disabled={typed.trim() !== board.slug} onClick={remove}>
            Delete board permanently
          </button>
          <button type="button" data-variant="ghost" id="deleteBoardCancel" onClick={cancel}>
            Cancel
          </button>
        </div>
      </Section>
    );
  }

  return (
    <Section id="deleteBoard" title="Delete this board" danger lead={lead}>
      <div className="sheet-actions">
        <button type="button" data-variant="primary" data-arc="danger" id="deleteBoardStart" onClick={() => setState({ step: "choice" })}>
          Delete board…
        </button>
      </div>
    </Section>
  );
}

const UPDATE_INSTRUCTIONS: Record<string, string> = {
  source: "git pull\npnpm install\npnpm run build:bundle\n# then restart Orbit",
  docker: "git pull\ndocker compose build\ndocker compose up -d",
  dist: "npm install -g @starlove/orbit@latest\n# then restart Orbit"
};

const UPDATE_MODE_LABEL: Record<string, string> = {
  source: "local / server",
  docker: "Docker",
  dist: "npm"
};

/**
 * "Version and updates": the version this Orbit runs and whether a newer one
 * is out, from the check at start (update-check.ts). With no answer (a host
 * with no version check) or the checks turned off, it reads "Not checked".
 * The new version takes the accent when an update is out, so it reads at a
 * glance.
 */
function UpdateSection() {
  const app = useOrbit();
  const info = useVersionInfo();
  const [checking, setChecking] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [updating, setUpdating] = useState(false);
  const mode = info?.deployMode || "source";
  const available = Boolean(info?.updateAvailable);
  const current = info?.current ? `v${info.current}` : "unknown";
  const showSelfUpdate = Boolean(info?.selfUpdate && available);
  const commands = UPDATE_INSTRUCTIONS[mode] ?? UPDATE_INSTRUCTIONS.source ?? "";

  const checkNow = (): void => {
    setChecking(true);
    void fetchVersionInfo(app, { force: true }).finally(() => setChecking(false));
  };

  const backUp = (): void => {
    setBackingUp(true);
    backUpAllBoards(app)
      .catch((error: unknown) => toast.error(`Backup failed: ${messageOr(error, "request failed")}`))
      .finally(() => setBackingUp(false));
  };

  const copyCommands = (): void => {
    copyText(commands).then(
      () => toast.success("Update commands copied"),
      () => toast.error("Couldn't copy. Select the commands and copy them yourself.")
    );
  };

  const updateNow = (): void => {
    if (!confirm("Update Orbit now? It will pull the latest code, rebuild, and restart. Back up your boards first.")) return;
    setUpdating(true);
    app.client.update().then(
      () => toast.success("Update started. Orbit will restart shortly; reload in a minute.", { duration: 9000 }),
      (error: unknown) => {
        toast.error(`Update failed to start: ${messageOr(error, "request failed")}`);
        setUpdating(false);
      }
    );
  };

  let chip: ReactNode;
  let statusLine: string;
  // Checks off (ORBIT_UPDATE_CHECK=0) or no answer: nothing was checked, so nothing is claimed.
  if (!info?.enabled) {
    chip = <span className="update-status-chip update-status-chip--idle">Not checked</span>;
    statusLine = "Check whether a newer version of Orbit has shipped.";
  } else if (info.error) {
    chip = <span className="update-status-chip update-status-chip--warn">Couldn't check</span>;
    statusLine = `Couldn't reach GitHub (${info.error}). Try again in a moment.`;
  } else if (available) {
    chip = (
      <span className="update-status-chip update-status-chip--available">
        <span className="update-status-dot" aria-hidden="true" />
        Update available
      </span>
    );
    statusLine = "Back up your boards, then update with the steps below.";
  } else {
    chip = (
      <span className="update-status-chip update-status-chip--current">
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L4.3 10.7a1 1 0 1 1 1.4-1.4l2.8 2.8 6.8-6.8a1 1 0 0 1 1.4 0z" clipRule="evenodd" />
        </svg>{" "}
        Up to date
      </span>
    );
    statusLine = "You have the latest version of Orbit.";
  }

  return (
    <Section id="versionUpdates" title="Version and updates">
      <p className="sheet-version">
        <span>{current}</span>
        {available && info?.latest ? (
          <>
            {" "}
            <span className="sheet-version-arrow" aria-hidden="true">
              →
            </span>{" "}
            <span className="sheet-version-next">v{info.latest}</span>
          </>
        ) : null}{" "}
        {chip}
      </p>
      <p className="sheet-lead" id="updateStatusLine">
        {statusLine}
      </p>
      <div className="sheet-actions">
        <button type="button" data-variant={available ? "secondary" : "primary"} id="updateCheckNow" disabled={checking} onClick={checkNow}>
          {checking ? "Checking…" : "Check now"}
        </button>
        <button type="button" data-variant="secondary" id="updateBackupBoards" disabled={backingUp} onClick={backUp}>
          {backingUp ? "Backing up…" : "Back up all boards"}
        </button>
        {showSelfUpdate ? (
          <button type="button" data-variant="primary" id="updateRunNow" disabled={updating} onClick={updateNow}>
            {updating ? "Updating…" : "Update now"}
          </button>
        ) : null}
      </div>
      {available ? (
        <More
          open
          title={
            <>
              How to update <span className="sheet-mode">{UPDATE_MODE_LABEL[mode] ?? mode}</span>
            </>
          }
        >
          <CodeBlock text={commands} what="the update commands" onCopy={copyCommands} copyAttrs={{ id: "updateCopyCommands" }} codeAttrs={{ id: "updateCommands" }} />
          {info?.changesUrl ? (
            <p className="sheet-lead">
              <a href={info.changesUrl} target="_blank" rel="noopener">
                View changes ↗
              </a>
            </p>
          ) : null}
        </More>
      ) : null}
    </Section>
  );
}
