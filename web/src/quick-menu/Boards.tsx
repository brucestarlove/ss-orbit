// Quick menu: the Pinned and Recent sections. A board row opens the board
// and says what's happening on it (an agent waiting or working, else when it
// was last active); its pin moves it between the two.

import { useMenu } from "./menu-context.ts";
import { Icon } from "./icons.tsx";
import { ago } from "./model.ts";
import type { MenuBoard } from "./model.ts";
import { Empty, QM, cssVars } from "./parts.tsx";

function BoardRow({ board }: { board: MenuBoard }) {
  const { s, view, adapter, actions } = useMenu();
  const key = `board-${board.id}`;
  const live = view.activity(board);
  const pinned = view.isPinned(board);
  return (
    <li data-k={key} className="qm-board">
      <a className="qm-board-main" data-act="open-board" data-fk={`board-open-${board.id}`} href={adapter.boardHref(board)} data-id={board.id} onClick={(e) => actions.openBoard(e, board)}>
        <span className="qm-planet" aria-hidden="true" style={cssVars({ "--c": board.colour })}>
          <span className="qm-sat qm-sat--planet" hidden={!live} data-state={live?.state} />
        </span>
        <span className="qm-board-text">
          <span className="qm-board-name">
            <span className="qm-board-title">{board.name}</span>
            <span className="qm-here-tag" hidden={board.id !== adapter.currentBoardId}>
              Here
            </span>
          </span>
          <span className="qm-board-meta">
            <span className="qm-board-place">{`${adapter.placeLabel} \u00b7 `}</span>
            <span className="qm-activity" data-state={live?.state}>
              {live ? live.words : board.lastActiveAt ? `active ${ago(board.lastActiveAt, s.now)}` : "not opened yet"}
            </span>
          </span>
        </span>
      </a>
      <button {...QM} className="qm-icon-btn qm-pin" data-act="pin" data-fk={`pin-${board.id}`} data-id={board.id} aria-pressed={pinned} aria-label={`Pin ${board.name}`} title={pinned ? "Unpin" : "Pin"} onClick={() => actions.pin(board)}>
        <Icon name="pin" />
      </button>
    </li>
  );
}

function BoardList({ name, boards }: { name: string; boards: MenuBoard[] }) {
  return (
    <ul data-k={name} className="qm-list" role="list">
      {boards.map((board) => (
        <BoardRow key={`board-${board.id}`} board={board} />
      ))}
    </ul>
  );
}

export function PinnedBody() {
  const { s, view } = useMenu();
  if (view.pinnedBoards.length) return <BoardList key="list-pinned" name="list-pinned" boards={view.pinnedBoards} />;
  if (!s.loaded) return <Empty key="empty-pinned" name="empty-pinned" words="Looking for your boards." />;
  return <Empty key="empty-pinned" name="empty-pinned" words={s.boards.length ? "Nothing pinned yet. Pin a board in Recent with its pin, and it stays here." : "Nothing pinned yet. Create a board, then pin it here."} />;
}

export function RecentBody() {
  const { s, view } = useMenu();
  if (view.recentBoards.length) return <BoardList key="list-recent" name="list-recent" boards={view.recentBoards} />;
  if (!s.loaded) return <Empty key="empty-recent" name="empty-recent" words="Looking for your boards." />;
  return <Empty key="empty-recent" name="empty-recent" words={s.boards.length ? "Every board is pinned." : "No boards yet. Create one from the Board menu and it shows here, last active first."} />;
}
