// @vitest-environment jsdom
// One card's markdown can never take the app down: quotes nest
// at most 32 deep and the rest reads as plain text, a thousand `>` included;
// and should rendering a description still throw, that card shows its text
// as it is while the board around it stays, and the workspace as a whole has
// a fallback of its own with a way to reload.

// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the build's globals, a script file with nothing to import
/// <reference path="../../web/src/env.d.ts" />
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import type { ComponentType, ReactNode } from "react";
import type { OrbitClient } from "../../src/client/types.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import { createOrbit } from "../../src/orbit.ts";
import { MAX_QUOTE_DEPTH, renderMarkdown } from "../../web/src/lib/format.ts";

vi.hoisted(() => {
  Object.assign(globalThis, { __ORBIT_EDITION__: "full", __ORBIT_VERSION__: "test" });
});

// A description holding this word makes the renderer throw, as a bug in it would.
vi.mock("../../web/src/lib/format.ts", async (original) => {
  const real = await original<typeof import("../../web/src/lib/format.ts")>();
  return {
    ...real,
    renderMarkdown: (value: unknown) => {
      if (String(value).includes("RENDERER-THROWS")) throw new RangeError("Maximum call stack size exceeded");
      return real.renderMarkdown(value);
    }
  };
});

// The web app's components, loaded by path: this project's own typecheck has no JSX (web/tsconfig.json checks them).
const VIEW = "../../web/src/OrbitBoardView.tsx";
const BOUNDARY = "../../web/src/ui/ErrorBoundary.tsx";

afterEach(() => {
  cleanup();
});

describe("a deep quote", () => {
  it("nests 32 quotes at most and keeps the rest as plain text, at any depth", () => {
    for (const depth of [3, MAX_QUOTE_DEPTH, MAX_QUOTE_DEPTH + 1, 3125, 50_000]) {
      const html = renderMarkdown(`${">".repeat(depth)} the bottom of the well`);
      const holder = document.createElement("div");
      holder.innerHTML = html;
      expect(holder.querySelectorAll("blockquote").length, `depth ${String(depth)}`).toBe(Math.min(depth, MAX_QUOTE_DEPTH));
      expect(holder.textContent).toContain("the bottom of the well");
    }
  });
});

describe("a card whose description can't be drawn", () => {
  it("shows its text as it is, and the board stays", async () => {
    const { OrbitBoardView } = (await import(VIEW)) as { OrbitBoardView: ComponentType<{ client: OrbitClient }> };
    const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
    const client = orbit.client(localOwnerActor());
    await client.boards.create({ name: "Harbor", slug: "harbor" });
    await client.tickets.create({ board: "harbor", title: "Deep well", description: "RENDERER-THROWS > > > the well" });
    await client.tickets.create({ board: "harbor", title: "Paint the door", description: "Two coats." });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      render(createElement(OrbitBoardView, { client }));
      await new Promise((done) => setTimeout(done, 300));
    });
    const toggles = await screen.findAllByRole("button", { name: /expand|show more|details/i }).catch(() => []);
    const all = toggles.length ? toggles : [...document.querySelectorAll<HTMLElement>("[data-card-toggle]")];
    expect(all.length, "the cards' expand buttons").toBeGreaterThan(1);
    await act(async () => {
      for (const toggle of all) fireEvent.click(toggle);
      await new Promise((done) => setTimeout(done, 100));
    });
    expect(document.querySelector(".card-description-plain")?.textContent).toBe("RENDERER-THROWS > > > the well");
    expect(document.body.textContent).toContain("Two coats.");
    expect(document.body.textContent).toContain("Paint the door");
    expect(document.querySelector(".workspace-failed")).toBeNull();
  });
});

describe("the workspace's own fallback", () => {
  it("shows one line and a Reload button when a part above the cards throws", async () => {
    const { ErrorBoundary, WorkspaceFailed } = (await import(BOUNDARY)) as { ErrorBoundary: ComponentType<{ fallback: ReactNode; children?: ReactNode }>; WorkspaceFailed: ComponentType };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new Error("a bug in the topbar");
    };
    render(createElement(ErrorBoundary, { fallback: createElement(WorkspaceFailed) }, createElement(Broken)));
    expect(screen.getByRole("alert").textContent).toContain("Your boards are saved.");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });
});
