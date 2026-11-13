/**
 * Trello's board export, read as an Orbit export: lists become lanes (roles
 * guessed from their names), cards become cards with their checklists,
 * links and due dates in the description, labels and comments come along.
 * Pure: it only reshapes the data it is given.
 */

import type { Clock, Ids } from "./context.ts";
import { slugify } from "./text.ts";

type Raw = Record<string, unknown>;

const isRaw = (value: unknown): value is Raw => value !== null && typeof value === "object" && !Array.isArray(value);
const rawList = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRaw) : []);
const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(/\r\n/g, "\n").trim();

export function looksLikeTrello(value: unknown): value is Raw {
  return isRaw(value) && Array.isArray(value.cards) && Array.isArray(value.lists) && (typeof value.id === "string" || typeof value.name === "string");
}

const LABEL_COLORS: Record<string, string> = {
  green: "#61bd4f",
  yellow: "#f2d600",
  orange: "#ff9f1a",
  red: "#eb5a46",
  purple: "#c377e0",
  blue: "#0079bf",
  sky: "#00c2e0",
  lime: "#51e898",
  pink: "#ff78cb",
  black: "#344563"
};

function byPosition(a: Raw, b: Raw): number {
  const pa = Number(a.pos ?? Number.MAX_SAFE_INTEGER);
  const pb = Number(b.pos ?? Number.MAX_SAFE_INTEGER);
  if (pa !== pb) return pa - pb;
  return text(a.id).localeCompare(text(b.id));
}

function dateFromObjectId(value: unknown): string | null {
  const id = text(value);
  if (!/^[0-9a-fA-F]{8}/.test(id)) return null;
  const seconds = Number.parseInt(id.slice(0, 8), 16);
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

function scopedId(ids: Ids, prefix: string, value: unknown): string {
  return `trello-${prefix}-${(text(value) || ids.next()).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function inferRole(name: unknown): string | null {
  const normalized = text(name).toLowerCase();
  if (!normalized) return null;
  if (/^ai ready$|ai[- ]ready/.test(normalized)) return "ai_ready";
  if (/review|qa|verify|validation/.test(normalized)) return "review";
  if (/doing|in progress|active|working|wip/.test(normalized)) return "in_progress";
  if (/done|complete|completed|shipped|closed/.test(normalized)) return "done";
  return null;
}

function labelName(label: Raw, names: unknown): string {
  const explicit = text(label.name);
  if (explicit) return explicit;
  const color = text(label.color);
  const named = color && isRaw(names) ? text(names[color]) : "";
  if (named) return named;
  return color ? `Trello ${color}` : "";
}

function priorityOf(card: Raw): number {
  const names = rawList(card.labels).map((label) => text(label.name || label.color).toLowerCase()).join(" ");
  if (/urgent|critical|blocker|high|red/.test(names)) return 4;
  if (/low|someday|backlog/.test(names)) return 1;
  return 2;
}

function checklistsText(checklists: Raw[]): string {
  return checklists
    .map((checklist) => {
      const items = rawList(checklist.checkItems).sort(byPosition);
      if (!items.length) return "";
      return [`Checklist: ${text(checklist.name) || "Untitled"}`, ...items.map((item) => `- [${item.state === "complete" ? "x" : " "}] ${text(item.name) || "Untitled item"}`)].join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

function attachmentsText(attachments: Raw[]): string {
  const lines = attachments.map((attachment) => {
    const name = text(attachment.name) || text(attachment.fileName) || "Attachment";
    const url = text(attachment.url);
    return url ? `- ${name}: ${url}` : `- ${name}`;
  });
  return lines.length ? ["Trello attachments:", ...lines].join("\n") : "";
}

function description(card: Raw, listName: string, checklists: Raw[]): string {
  const parts: string[] = [];
  const desc = text(card.desc);
  if (desc) parts.push(desc);
  const meta: string[] = [];
  if (card.idShort) meta.push(`Trello card #${text(card.idShort)}`);
  if (listName) meta.push(`List: ${listName}`);
  if (card.shortUrl || card.url) meta.push(`URL: ${text(card.shortUrl || card.url)}`);
  if (card.due) meta.push(`Due: ${text(card.due)}${card.dueComplete ? " (complete)" : ""}`);
  if (card.closed) meta.push("Archived in Trello: yes");
  if (meta.length) parts.push(["Imported from Trello:", ...meta.map((line) => `- ${line}`)].join("\n"));
  const checks = checklistsText(checklists);
  if (checks) parts.push(checks);
  const files = attachmentsText(rawList(card.attachments));
  if (files) parts.push(files);
  return parts.join("\n\n");
}

/** A Trello export as an Orbit export, for the board `target` names (or one named from Trello's). */
export function trelloToSnapshot(trello: Raw, target: { id?: string; slug?: string; repo_url?: string; default_branch?: string }, clock: Clock, ids: Ids): Raw {
  const time = clock.now();
  const boardName = text(trello.name) || "Imported Trello Board";
  const boardSlug = target.slug || slugify(boardName) || `trello-${ids.next().slice(0, 8)}`;

  const labels = new Map<string, Raw>();
  const addLabel = (raw: Raw): void => {
    const key = text(raw.id) || `${text(raw.color) || "label"}-${text(raw.name)}`;
    const name = labelName(raw, trello.labelNames);
    if (!name || labels.has(key)) return;
    labels.set(key, { id: scopedId(ids, "label", key), name, color: LABEL_COLORS[text(raw.color).toLowerCase()] ?? "#64748b", created_at: dateFromObjectId(raw.id) ?? time });
  };
  for (const label of rawList(trello.labels)) addLabel(label);
  for (const card of rawList(trello.cards)) for (const label of rawList(card.labels)) addLabel(label);

  const checklists = new Map<string, Raw[]>();
  const addChecklist = (cardId: string, checklist: Raw): void => {
    if (!cardId) return;
    checklists.set(cardId, [...(checklists.get(cardId) ?? []), checklist]);
  };
  for (const checklist of rawList(trello.checklists)) addChecklist(text(checklist.idCard), checklist);
  for (const card of rawList(trello.cards)) for (const checklist of rawList(card.checklists)) addChecklist(text(card.id), checklist);

  const commentsByCard = new Map<string, Raw[]>();
  for (const action of rawList(trello.actions)) {
    if (action.type !== "commentCard") continue;
    const data = isRaw(action.data) ? action.data : {};
    const cardId = isRaw(data.card) ? text(data.card.id) : "";
    if (!cardId) continue;
    commentsByCard.set(cardId, [...(commentsByCard.get(cardId) ?? []), action]);
  }
  for (const actions of commentsByCard.values()) actions.sort((a, b) => text(a.date).localeCompare(text(b.date)));

  const lists = rawList(trello.lists).sort(byPosition);
  const rolesSeen = new Set<string>();
  const firstOpen = lists.findIndex((list) => !list.closed);
  const defaultIndex = firstOpen >= 0 ? firstOpen : 0;
  const states = lists.map((list, index) => {
    let role = inferRole(list.name);
    if (role && rolesSeen.has(role)) role = null;
    if (role) rolesSeen.add(role);
    return {
      id: scopedId(ids, "list", list.id || `${index + 1}`),
      name: text(list.name) || `Trello List ${index + 1}`,
      position: index,
      is_default: index === defaultIndex ? 1 : 0,
      role,
      created_at: dateFromObjectId(list.id) ?? time
    };
  });
  const fallbackState = states[0]?.id;
  const stateOfList = new Map(lists.map((list, index) => [text(list.id), states[index]?.id ?? fallbackState]));

  const tickets: Raw[] = [];
  const comments: Raw[] = [];
  rawList(trello.cards)
    .sort(byPosition)
    .forEach((card, index) => {
      const cardId = text(card.id);
      const ticketId = scopedId(ids, "card", cardId || `${index + 1}`);
      const stateId = stateOfList.get(text(card.idList)) ?? fallbackState;
      if (!stateId) return;
      const updatedAt = text(card.dateLastActivity) || time;
      const cardLabels: Raw[] = [];
      const seen = new Set<unknown>();
      const addById = (rawId: string): void => {
        const label = labels.get(rawId);
        if (label && !seen.has(label.id)) {
          seen.add(label.id);
          cardLabels.push(label);
        }
      };
      for (const label of rawList(card.labels)) addById(text(label.id) || `${text(label.color) || "label"}-${text(label.name)}`);
      for (const labelId of Array.isArray(card.idLabels) ? card.idLabels : []) addById(text(labelId));
      const listName = text(lists.find((list) => text(list.id) === text(card.idList))?.name);
      tickets.push({
        id: ticketId,
        number: index + 1,
        title: text(card.name) || `Untitled Trello card ${index + 1}`,
        description: description(card, listName, checklists.get(cardId) ?? []),
        type: "task",
        parent_ticket_id: null,
        ai_plan: "",
        implementation_summary: "",
        implementation_updates: "",
        nebula_url: "",
        state_id: stateId,
        priority: priorityOf(card),
        created_by: "trello-import",
        created_at: dateFromObjectId(card.id) ?? updatedAt,
        updated_at: updatedAt,
        archived_at: card.closed ? updatedAt : null,
        labels: cardLabels
      });
      (commentsByCard.get(cardId) ?? []).forEach((action, i) => {
        const member = isRaw(action.memberCreator) ? action.memberCreator : {};
        const data = isRaw(action.data) ? action.data : {};
        comments.push({
          id: scopedId(ids, "comment", action.id || `${cardId}-${i + 1}`),
          ticket_id: ticketId,
          author: text(member.fullName) || text(member.username) || "Trello",
          kind: "human_comment",
          body: text(data.text),
          omitted_for_ai: 0,
          created_at: text(action.date) || updatedAt
        });
      });
    });

  return {
    format: "orbit-board-export",
    source_format: "trello-board-export",
    version: 9,
    exported_at: time,
    include_attachments: false,
    imported_counts: { states: states.length, tickets: tickets.length, comments: comments.length, labels: labels.size },
    board: {
      id: target.id ?? scopedId(ids, "board", trello.id || ids.next()),
      slug: boardSlug,
      name: boardName,
      repo_url: target.repo_url ?? "",
      default_branch: target.default_branch ?? "main",
      project_notes: text(trello.desc) ? `Imported from Trello.\n\n${text(trello.desc)}` : "Imported from Trello.",
      agent_instructions: "",
      ai_enabled: 1,
      created_at: text(trello.dateLastActivity) || time,
      updated_at: time
    },
    states,
    labels: [...labels.values()],
    tickets,
    comments: comments.filter((comment) => comment.body),
    review_verdicts: [],
    relations: [],
    attachments: [],
    board_entries: [],
    events: []
  };
}
