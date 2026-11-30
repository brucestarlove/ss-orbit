// The card's record: its Status History (each move between lanes and each
// change of title, who made it and when) and its Comments, with the box that adds one. Agents' notes
// can be kept out of what agents read ("AI Ignore") on a board with agents.

import { useState } from "react";
import type { SubmitEvent } from "react";
import type { Comment } from "../../../src/core/model.ts";
import type { HistoryEntry } from "../../../src/core/tickets.ts";
import { formatActorLabel, formatCommentAuthor } from "../lib/actor-labels.ts";
import { cleanText, formatDate } from "../lib/format.ts";
import { indentOnTab } from "../lib/text-editing.ts";
import { useOrbit } from "../orbit/context.tsx";
import { SectionPanel } from "../ui/Panel.tsx";
import { toast } from "../ui/toast.ts";
import { isRecord, text } from "./detail.ts";
import type { CardActions } from "./detail.ts";

export function StatusHistoryPanel({ history }: { history: HistoryEntry[] }) {
  return (
    <SectionPanel section="status-history" title="Status History">
      <div className="settings-row">
        {history.length ? (
          history.map((event) => {
            const body = isRecord(event.body) ? event.body : {};
            const renamed = event.type === "title_changed";
            const from = text(body.from) || "?";
            const to = text(body.to) || text(body.state) || text(body.next_state) || "?";
            // A change of title says so; its earlier title is missing when the card's record holds none.
            const route = renamed ? (text(body.from) ? `Title: ${from} → ${to}` : `Title: ${to}`) : `${from} → ${to}`;
            // A take is always an agent's; its event names the agent's id as agent_id.
            const claimed = event.type === "agent_claimed";
            const by = formatActorLabel({ actor: event.actor, actorType: text(body.actor_type) || (claimed ? "agent" : "human"), actorId: claimed ? body.agent_id : body.actor_id });
            return (
              <div key={event.id} className="comment status-change">
                <div className="comment-meta">
                  <span className="status-route">{route}</span>{" "}
                  <span>{`${by} · ${formatDate(event.created_at)}`}</span>
                </div>
              </div>
            );
          })
        ) : (
          <p className="description">No status changes yet.</p>
        )}
      </div>
    </SectionPanel>
  );
}

export function CommentsPanel({ ticketId, comments, aiEnabled, refresh }: { ticketId: string; comments: Comment[]; aiEnabled: boolean; refresh: CardActions["refresh"] }) {
  const app = useOrbit();
  // The comment being written: its own, so a live update to the card never touches it.
  const [draft, setDraft] = useState("");

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const sent = draft;
    const body = cleanText(sent).trim();
    if (!body) return;
    try {
      await app.call(() => app.client.comments.create(ticketId, { body }, app.hint()));
    } catch {
      return;
    }
    // Words typed while it was sending stay.
    setDraft((now) => (now === sent ? "" : now));
    refresh();
  };

  const toggleAi = async (comment: Comment): Promise<void> => {
    const omit = !comment.omitted_for_ai;
    try {
      await app.call(() => app.client.comments.update(ticketId, comment.id, { omitted_for_ai: omit }, app.hint()));
    } catch {
      return;
    }
    toast.info(omit ? "Comment omitted from AI context" : "Comment included in AI context");
    refresh();
  };

  return (
    <SectionPanel section="comments" title="Comments">
      <div className="settings-row">
        {comments.length ? comments.map((comment) => <CommentRow key={comment.id} comment={comment} aiEnabled={aiEnabled} onToggleAi={() => void toggleAi(comment)} />) : <p className="description">No comments yet.</p>}
        <form className="comment-form" id="detailCommentForm" onSubmit={(event) => void submit(event)}>
          <textarea
            name="body"
            placeholder="Add a comment, decision, or instruction..."
            required
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              indentOnTab(event, setDraft);
            }}
          />
          <button type="submit" className="detail-action-btn" data-variant="ghost">
            Comment
          </button>
        </form>
      </div>
    </SectionPanel>
  );
}

function CommentRow({ comment, aiEnabled, onToggleAi }: { comment: Comment; aiEnabled: boolean; onToggleAi: () => void }) {
  const omitted = Boolean(comment.omitted_for_ai);
  const kind = comment.kind === "human_comment" ? "" : comment.kind.replace(/_/g, " ");
  return (
    <div className={`comment ${comment.kind === "checkpoint" ? "checkpoint" : ""} ${aiEnabled && omitted ? "is-ai-omitted" : ""}`} data-comment-id={comment.id}>
      <div className="comment-head">
        <div className="comment-head-main">
          <div className="comment-head-title">
            <strong>{formatCommentAuthor(comment)}</strong>{" "}
            {kind ? <span className="comment-kind-pill">{kind}</span> : null}
          </div>
        </div>
      </div>
      <div className="comment-body preserved-text-body">{cleanText(comment.body)}</div>
      <div className="comment-footer">
        <span className="comment-footer-meta">{formatDate(comment.created_at)}</span>{" "}
        {aiEnabled ? (
          <button
            type="button"
            className="comment-ai-toggle detail-action-btn"
            data-variant="ghost"
            data-comment-action="toggle-ai-omission"
            data-comment-id={comment.id}
            data-omitted-for-ai={omitted ? "true" : "false"}
            onClick={onToggleAi}
          >
            {omitted ? "AI Include" : "AI Ignore"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
