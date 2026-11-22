// Settings > AI (on a computer's Orbit): the switch that turns AI on for the
// board, first and alone when it's off; then the board's instructions for
// agents, which a person writes once and agents read on every card; then
// Connect your agents, where the person says which kind of agent they have and
// sees only its steps (the sentence for agents with a shell, the setup for MCP
// apps).

import { useEffect, useState } from "react";
import type { BoardManual } from "../../../src/core/boards.ts";
import type { Board } from "../../../src/core/model.ts";
import { cleanText, escapeHtml, renderPreservedText } from "../lib/format.ts";
import { useBoardStates, useOrbit } from "../orbit/context.tsx";
import { EditableTextView, useEditableText } from "../ui/EditableText.tsx";
import { toast } from "../ui/toast.ts";
import {
  MCP_MAIN_APPS,
  MCP_MORE_APPS,
  MCP_OTHER_APP,
  REMOTE_ONLY_APPS_LINE,
  connectSentence,
  connectSetupOptions,
  isLoopbackHost,
  mcpApp,
  mcpInstallLink,
  mcpSetupText,
  pageApiUrl,
  runsInContainer,
  safeAgentName
} from "./connect-agents.ts";
import type { McpApp } from "./connect-agents.ts";
import { CheckRow, CodeBlock, Section, Segmented, Switch, copyText } from "./parts.tsx";

type Deployment = BoardManual["deployment"];
type AgentKind = "shell" | "mcp";

const AGENT_KINDS: { value: AgentKind; label: string }[] = [
  { value: "shell", label: "An agent with a shell" },
  { value: "mcp", label: "An app that uses MCP" }
];

/** The agents' lanes, by the role each plays. */
const AGENT_LANES = [
  { name: "AI Ready", role: "ai_ready" },
  { name: "In Progress", role: "in_progress" },
  { name: "Review", role: "review" }
] as const;

/** "AI Ready, In Progress and Review", of the names given. */
function listed(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}` : (names[0] ?? "");
}

export function AiTab({ board }: { board: Board }) {
  const app = useOrbit();
  const lanes = useBoardStates();
  // What turning AI on would add: the agents' lanes this board lacks.
  const lacking = AGENT_LANES.filter((lane) => !lanes.some((l) => l.role === lane.role)).map((lane) => lane.name);
  // The switch as just pressed, until the board reads it back.
  const [pendingAi, setPendingAi] = useState<boolean | null>(null);
  const aiEnabled = pendingAi ?? board.ai_enabled !== 0;

  const setAi = (enabled: boolean): void => {
    setPendingAi(enabled);
    const added = lacking;
    void (async () => {
      await app.call(() => app.client.boards.update(board.id, { ai_enabled: enabled }));
      await app.load();
      toast.success(enabled ? (added.length ? `AI is on: added ${listed(added)}` : "AI is on: the AI Ready, In Progress and Review lanes are ready") : "AI is off: AI Ready is hidden");
    })()
      .catch(() => undefined)
      .finally(() => setPendingAi(null));
  };

  return (
    <div className="settings-sheet">
      <Section
        id="aiOnBoard"
        title="AI on this board"
        aside={<Switch id="aiEnabledToggle" checked={aiEnabled} labelledBy="aiOnBoardHeading" onChange={(event) => setAi(event.currentTarget.checked)} />}
        lead={
          !aiEnabled && lacking.length ? (
            <>
              Turning this on adds the <strong>{listed(lacking)}</strong> {lacking.length === 1 ? "lane" : "lanes"} to this board, shows agent fields on cards, and lets agents connect.
            </>
          ) : (
            <>
              Adds the <strong>AI Ready</strong>, <strong>In Progress</strong> and <strong>Review</strong> lanes if they're missing, shows agent fields on cards, and lets agents connect. Turning it off hides AI Ready; its cards stay where they are.
            </>
          )
        }
      />
      {aiEnabled ? <AgentInstructions board={board} /> : null}
      {aiEnabled ? <ConnectAgents board={board} /> : null}
    </div>
  );
}

const INSTRUCTIONS_PLACEHOLDER = "This project is about…\n\nHow agents should work on it: the stack, the rules, how to check their work.";

function AgentInstructions({ board }: { board: Board }) {
  const app = useOrbit();
  const instructions = board.agent_instructions;
  const field = useEditableText({
    value: instructions,
    fieldName: "agent_instructions",
    multiline: true,
    ariaLabel: "Edit agent instructions",
    onCommit: async (next) => {
      try {
        app.upsertBoard(await app.call(() => app.client.boards.update(board.id, { agent_instructions: cleanText(next) })));
        toast.success("Saved");
      } catch {
        // Said in a toast already.
      }
    }
  });
  const shown = field.edit.shown;
  const hasInstructions = Boolean(shown.trim());
  return (
    <Section id="agentInstructions" title="Agent instructions">
      <div className="inline-md-field">
        <EditableTextView
          field={field}
          noun="agent instructions"
          name="Agent instructions"
          noButton
          has={hasInstructions}
          fieldName="agent_instructions"
          lead={<p className="sheet-lead">Agents read this whenever they work on this board's cards.</p>}
          html={hasInstructions ? renderPreservedText(shown) : escapeHtml(INSTRUCTIONS_PLACEHOLDER)}
          bodyClassName={`inline-md-field-body preserved-text-body editable-field settings-agent-instructions-body${hasInstructions ? "" : " is-placeholder"}`}
        />
      </div>
    </Section>
  );
}

/** Where this Orbit runs (its data folder and server path), which the setup text names; read once per board. */
function useDeployment(boardId: string): { loaded: boolean; deployment: Deployment } {
  const app = useOrbit();
  const [read, setRead] = useState<{ boardId: string; deployment: Deployment } | null>(null);
  useEffect(() => {
    let live = true;
    app.call(() => app.client.boards.context(boardId)).then(
      (manual) => {
        if (live) setRead({ boardId, deployment: manual.deployment });
      },
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [app, boardId]);
  return read?.boardId === boardId ? { loaded: true, deployment: read.deployment } : { loaded: false, deployment: undefined };
}

/** Says a copy worked, or how to copy by hand when it didn't. */
function copyWithToast(text: string, done: string): void {
  copyText(text).then(
    () => toast.success(done),
    () => toast.error("Couldn't copy. Select the text and copy it yourself.")
  );
}

/**
 * Connect your agents. Agents with a shell need only `orbit` and the
 * sentence, which costs them fewer tokens, so that path comes first; MCP apps
 * get one user-wide server named orbit.
 */
function ConnectAgents({ board }: { board: Board }) {
  const slug = board.slug || "your-board";
  const { loaded, deployment } = useDeployment(board.id);
  if (!loaded) return null;
  if (runsInContainer(deployment)) {
    return (
      <Section id="connectAgents" title="Connect your agents">
        <p className="sheet-lead">
          Orbit runs in a container, so its /app/lib/mcp-server.js and /data paths don't exist where your agent runs. Install Orbit there (<code>npm i -g @starlove/orbit</code>), then give the agent <code>ORBIT_MODE=remote</code>, <code>ORBIT_API_URL=&lt;your private Orbit address&gt;</code> and <code>ORBIT_BOARD={slug}</code>, for <code>orbit</code> in a shell or <code>orbit mcp</code> in an MCP app. Keep the address private: this release doesn't sign in remote clients, so anyone who reaches it owns the board.
        </p>
      </Section>
    );
  }
  return <ConnectAgentsSetup slug={slug} deployment={deployment} />;
}

function ConnectAgentsSetup({ slug, deployment }: { slug: string; deployment: Deployment }) {
  const [kind, setKind] = useState<AgentKind>("shell");
  // A page opened from another address than loopback isn't on the computer Orbit runs on, so the
  // agent is most likely elsewhere too: the steps start in remote form, and the person can switch.
  const [elsewhere, setElsewhere] = useState(() => !isLoopbackHost(window.location.hostname));
  const apiUrl = pageApiUrl(window.location);
  const remote = elsewhere ? apiUrl : "";

  return (
    <Section id="connectAgents" title="Connect your agents">
      <Segmented label="Your agent is" labelId="agentKindLabel" options={AGENT_KINDS} value={kind} onChange={setKind} />
      <CheckRow
        id="connectElsewhereToggle"
        checked={elsewhere}
        onChange={(event) => setElsewhere(event.currentTarget.checked)}
        title="My agent runs on another computer"
      />
      {kind === "shell" ? <ShellSteps slug={slug} remote={remote} /> : <McpSteps deployment={deployment} remote={remote} />}
    </Section>
  );
}

function ShellSteps({ slug, remote }: { slug: string; remote: string }) {
  const sentence = connectSentence(slug, remote);
  return (
    <div className="sheet-steps">
      <p className="sheet-lead">
        Claude Code, Codex, Cursor, Copilot CLI, Gemini CLI, OpenCode, Hermes Agent, OpenClaw, Pi, goose and most other coding agents need only the <code>orbit</code> command,{" "}
        {remote ? (
          <>
            installed on their computer (<code>npm i -g @starlove/orbit</code>)
          </>
        ) : (
          "which came with Orbit"
        )}
        . Say this to your agent once, or put it in the project's AGENTS.md or CLAUDE.md so every session knows:
      </p>
      <CodeBlock text={sentence} what="the sentence" onCopy={() => copyWithToast(sentence, "Sentence copied")} copyAttrs={{ "data-copy-connect": "sentence" }} codeAttrs={{ "data-connect-sentence": "" }} />
    </div>
  );
}

function AppOption({ app }: { app: McpApp }) {
  return <option value={app.id}>{app.label}</option>;
}

function McpSteps({ deployment, remote }: { deployment: Deployment; remote: string }) {
  const [appId, setAppId] = useState(MCP_MAIN_APPS[0]?.id ?? MCP_OTHER_APP.id);
  const [agentName, setAgentName] = useState(mcpApp(appId).agentName);
  const [fullPath, setFullPath] = useState(false);
  const chosen = mcpApp(appId);
  const options = connectSetupOptions(deployment, { agentName: safeAgentName(agentName), fullPath, remote });
  const setup = mcpSetupText(appId, options);
  const link = mcpInstallLink(appId, options);
  const external = link?.href.startsWith("https:") ?? false;

  return (
    <div className="sheet-steps">
      <p className="sheet-lead">Add one server for your user, named orbit. Cards show the agent's name, so you can tell your agents apart.</p>
      <div className="control-grid sheet-fields">
        <label className="control-field">
          <span className="control-field-label">Agent app</span>
          <select
            id="mcpClientSelect"
            className="select-chevron-field"
            value={appId}
            onChange={(event) => {
              const next = mcpApp(event.currentTarget.value);
              setAppId(next.id);
              // Each app suggests its own agent name.
              setAgentName(next.agentName);
            }}
          >
            {MCP_MAIN_APPS.map((app) => (
              <AppOption key={app.id} app={app} />
            ))}
            <optgroup label="More apps">
              {MCP_MORE_APPS.map((app) => (
                <AppOption key={app.id} app={app} />
              ))}
            </optgroup>
            <AppOption app={MCP_OTHER_APP} />
          </select>
        </label>
        <label className="control-field">
          <span className="control-field-label">Agent name</span>
          <input id="mcpAgentNameInput" value={agentName} autoComplete="off" spellCheck={false} onChange={(event) => setAgentName(event.currentTarget.value)} />
        </label>
      </div>
      <p className="sheet-note">{REMOTE_ONLY_APPS_LINE}</p>
      <p className="sheet-lead" data-mcp-helper="">
        {chosen.where}
      </p>
      <CodeBlock
        text={setup}
        what={`the ${chosen.label} setup`}
        onCopy={() => copyWithToast(setup, "Setup copied")}
        copyAttrs={{ "data-copy-connect": "setup" }}
        codeAttrs={{ "data-mcp-config": "" }}
        extra={
          link ? (
            <a className="sheet-quiet-button" href={link.href} data-mcp-install="" target={external ? "_blank" : undefined} rel={external ? "noopener" : undefined}>
              {link.label}
            </a>
          ) : null
        }
      />
      {remote ? null : (
        <CheckRow
          id="mcpFullPathToggle"
          checked={fullPath}
          onChange={(event) => setFullPath(event.currentTarget.checked)}
          title="The app can't find orbit"
          description="Use the full path to Orbit instead, for apps started outside your terminal."
        />
      )}
    </div>
  );
}
