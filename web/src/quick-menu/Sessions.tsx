// Quick menu: the Sessions section. Agents' sessions grouped as waiting for
// you, working now and finished; each row opens its card and can be
// dismissed (its x, or a swipe). Agent names and an agent's question are text
// someone else wrote, so they're drawn as text.

import { useMenu } from "./menu-context.ts";
import { Icon } from "./icons.tsx";
import { GROUPS, STATE_WORDS, agentName, ago, detailWords, whatWords } from "./model.ts";
import type { MenuSession } from "./model.ts";
import { Empty, QM, cssVars } from "./parts.tsx";

function SessionRow({ session: x }: { session: MenuSession }) {
  const { s, view, adapter, actions, swipe } = useMenu();
  const key = `ses-${x.id}`;
  return (
    <li data-k={key} className="qm-ses" data-ses={x.id} data-state={x.state} onPointerDown={(e) => swipe.down(e, x.id)} onPointerMove={swipe.move} onPointerUp={swipe.end} onPointerCancel={swipe.cancel}>
      <span className="qm-sat" aria-hidden="true" data-state={x.state} />
      <a className="qm-ses-main" data-act="open-session" data-fk={`ses-open-${x.id}`} href={adapter.sessionHref(x)} data-id={x.id} onClick={(e) => actions.openSession(e, x)}>
        <span className="qm-ses-line">
          <strong className="qm-ses-agent">{agentName(x)}</strong> <span className="qm-ses-what">{whatWords(x.what)}</span>
        </span>
        <span className="qm-ses-detail" hidden={!x.detail}>
          {detailWords(x)}
        </span>
        <span className="qm-ses-meta">
          <span className="qm-dot" aria-hidden="true" style={cssVars({ "--c": view.boardById(x.board.id)?.colour || "currentColor" })} />
          <span className="qm-ses-where">{`${x.board.name} \u00b7 ${ago(x.at, s.now)}`}</span>
        </span>
      </a>
      <button {...QM} className="qm-x" data-act="dismiss" data-fk={`ses-x-${x.id}`} data-id={x.id} aria-label={`Dismiss ${agentName(x)} on ${x.board.name}`} onClick={() => actions.dismiss(x.id)}>
        <Icon name="x" />
      </button>
    </li>
  );
}

/** What Sessions shows when it has no rows, by why. */
function emptyWords(loaded: boolean, failed: boolean, boards: number, sessions: number): string {
  if (!loaded) return "Looking for agents on your boards.";
  if (failed) return "Sessions didn't load. Orbit tries again in 30 seconds while this menu is open.";
  if (!boards) return "No boards yet, so no agents either. When an agent writes on one of your boards, its session shows here for two hours.";
  if (sessions) return "All quiet. The sessions left are dismissed.";
  return "All quiet. No agent has written on your boards in the last two hours. When one does, its session shows here.";
}

export function SessionsBody() {
  const { s, view, actions } = useMenu();
  const groups = GROUPS.map((g) => ({ g, items: view.shownSessions.filter((x) => x.state === g) })).filter(({ items }) => items.length);
  return (
    <>
      {groups.map(({ g, items }) => (
        <div key={`grp-${g}`} data-k={`grp-${g}`} className="qm-group">
          <h4 className="qm-group-title" data-state={g}>
            {STATE_WORDS[g]} <span className="qm-count">{String(items.length)}</span>
          </h4>
          <ul className="qm-list" role="list">
            {items.map((x) => (
              <SessionRow key={`ses-${x.id}`} session={x} />
            ))}
          </ul>
        </div>
      ))}
      {groups.length ? null : <Empty key="empty-sessions" name="empty-sessions" words={emptyWords(s.loaded, s.sessionsFailed, s.boards.length, s.sessions.length)} />}
      {view.hiddenCount ? (
        <p key="dismissed-foot" data-k="dismissed-foot" className="qm-foot">
          <span className="qm-foot-count">{`${view.hiddenCount} dismissed in this browser.`}</span>{" "}
          <button {...QM} className="qm-link-btn" data-act="restore" data-fk="restore" onClick={actions.restore}>
            Show them again
          </button>
        </p>
      ) : null}
    </>
  );
}
