// The page the browser store spec runs in: the IndexedDB adapter on the
// page's real IndexedDB, Web Locks and BroadcastChannel, with the
// conformance suite and a few calls a second tab uses. Bundled by
// e2e/store-conformance.spec.mjs with esbuild; nothing else imports it.

import { openIndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import type { IndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import type { BoardChange } from "../../src/core/model.ts";
import { blobConformanceCases, runStoreConformance } from "../../src/store/conformance.ts";
import type { ConformanceResult } from "../../src/store/conformance.ts";

let databases = 0;
const prefix = `orbit-browser-${String(Date.now())}`;

function remove(name: string): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => {
      resolve();
    };
    request.onerror = () => {
      resolve();
    };
    request.onblocked = () => {
      resolve();
    };
  });
}

async function conformance(): Promise<{ results: ConformanceResult[]; locks: boolean; channel: boolean }> {
  const results = await runStoreConformance(() => {
    const name = `${prefix}-${String(++databases)}`;
    // No locks or channel named: the page's own Web Locks and BroadcastChannel.
    return { open: () => openIndexedDbStore({ name }), dispose: () => remove(name) };
  });
  for (const testCase of blobConformanceCases) {
    const store = await openIndexedDbStore({ name: `${prefix}-blobs-${String(++databases)}` });
    try {
      await testCase.run(store.blobs);
      results.push({ name: `blobs: ${testCase.name}`, ok: true });
    } catch (error) {
      results.push({ name: `blobs: ${testCase.name}`, ok: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      await store.close();
    }
  }
  return { results, locks: "locks" in navigator && typeof navigator.locks.request === "function", channel: typeof BroadcastChannel === "function" };
}

const at = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
let tab: IndexedDbStore | null = null;
const heard: BoardChange[] = [];

/** This tab's store over the shared database `name`, listening to board b1 when it exists. */
async function openTab(name: string): Promise<void> {
  tab = await openIndexedDbStore({ name });
  if (!(await tab.boards.get("b1"))) {
    await tab.boards.create({ id: "b1", slug: "harbor", name: "Harbor", repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1, created_at: at(0), updated_at: at(0), links: null }, (w) =>
      w.states.insert({ id: "todo", board_id: "b1", name: "Todo", position: 0, is_default: 1, role: null, created_at: at(0) })
    );
  }
  (await tab.board("b1")).watch((change) => heard.push(change));
}

/** `count` cards made one after another, each with its event; their numbers. */
async function makeCards(label: string, count: number): Promise<number[]> {
  if (!tab) throw new Error("openTab first");
  const board = await tab.board("b1");
  const numbers: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `${label}-${String(i)}`;
    numbers.push(
      await board.write(async (w) => {
        const card = await w.tickets.create({
          id, board_id: "b1", title: id, description: "", type: "task", parent_ticket_id: null, ai_plan: "", plan_artifact_path: "", implementation_summary: "",
          implementation_artifact_path: "", implementation_updates: "", nebula_url: "", state_id: "todo", priority: 2, created_by: "local", created_at: at(1), updated_at: at(1), archived_at: null
        });
        await w.events.append({ id: `e-${id}`, ticket_id: id, actor: "local", type: "ticket_created", body_json: JSON.stringify({ title: id }), created_at: at(1) });
        return card.number;
      })
    );
  }
  return numbers;
}

async function cards(): Promise<string[]> {
  if (!tab) throw new Error("openTab first");
  return (await (await tab.board("b1")).read((r) => r.tickets.list())).map((card) => card.id).sort();
}

const heardIds = (): string[] => heard.map((change) => String(change.ticket_id));

Object.assign(window, { orbitStore: { conformance, openTab, makeCards, cards, heardIds } });
