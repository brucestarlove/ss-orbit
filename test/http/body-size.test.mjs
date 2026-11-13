// A JSON body is read whole, however it arrives, up to 100 MiB (an export
// with its images, long text from agents and ss-intake), then refused with
// payload_too_large: on a real `orbit run`, so the server's own transport is
// the one judged.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { exited, freePortIn, scratch, startOrbit } from "../support/orbit-under-test.mjs";

let box;
let server;
beforeAll(async () => {
  box = scratch("body-size");
  server = await startOrbit({ box, port: await freePortIn(13790, 13799) });
});
afterAll(async () => {
  await server.stop();
  await exited(server.child);
  box.remove();
});

const post = (path, body) => fetch(`${server.base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body, duplex: "half" });

describe("a JSON body", () => {
  test("of several MiB is read whole: an import of a board whose card holds 6 MiB of text", async () => {
    expect((await post("/api/boards", JSON.stringify({ name: "Harbor", slug: "harbor" }))).status).toBe(201);
    const exported = await (await fetch(`${server.base}/api/boards/harbor/export`)).json();
    const long = "lamp ".repeat((6 * 1024 * 1024) / 5);
    const card = { id: "big-card", number: 1, title: "A long log", description: long, type: "task", state_id: exported.states[0].id, priority: 2, created_at: exported.board.created_at, updated_at: exported.board.created_at };
    const body = JSON.stringify({ snapshot: { ...exported, tickets: [card] }, create_new: true, slug: "harbor-big" });
    expect(body.length).toBeGreaterThan(6 * 1024 * 1024);
    const answer = await post("/api/admin/import", body);
    expect(answer.status, (await answer.clone().text()).slice(0, 300)).toBe(201);
    const read = await (await fetch(`${server.base}/api/bootstrap?board=harbor-big`)).json();
    expect(read.tickets[0].description.length, "every character").toBe(long.length);
  });

  test("past 100 MiB is refused with payload_too_large as it arrives", async () => {
    const chunk = new TextEncoder().encode("x".repeat(1024 * 1024));
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (sent === 0) controller.enqueue(new TextEncoder().encode('{"name":"'));
        if (sent >= 101) {
          controller.enqueue(new TextEncoder().encode('"}'));
          controller.close();
          return;
        }
        controller.enqueue(chunk);
        sent += 1;
      }
    });
    const answer = await post("/api/boards", stream).catch((error) => ({ status: 0, error }));
    if (answer.status === 0) {
      // The server may close the connection once it has refused; then its answer is in no stream.
      expect(String(answer.error)).toMatch(/fetch failed|terminated|socket|reset/i);
    } else {
      expect(answer.status).toBe(413);
      expect((await answer.json()).error).toBe("payload_too_large");
    }
    expect(sent, "the body was refused before it was all read").toBeLessThanOrEqual(101);
    const boards = await (await fetch(`${server.base}/api/boards`)).json();
    expect(boards.boards.map((board) => board.slug).sort(), "nothing made").toEqual(["harbor", "harbor-big"]);
  });
});
