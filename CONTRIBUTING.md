# Contributing to Starscape Orbit

Thanks for helping improve Orbit. The most useful issue reports treat the issue as evidence, not just a request. Share what you saw, what you expected, and enough context that someone else can reproduce or reason about it.

## Before You Open an Issue

- Search existing issues for the same bug, request, or discussion.
- Use the matching issue template when GitHub asks what kind of issue you want to open.
- Keep one issue focused on one problem or one feature request.
- Include exact commands, screenshots, logs, or small examples when they help explain the behavior.
- Mark uncertainty directly. It is fine to say "I am not sure if this is related, but..."

## Bug Reports

A good bug report answers these questions:

- What did you do?
- What happened?
- What did you expect to happen instead?
- Can you reproduce it? If yes, what are the smallest steps?
- What environment did it happen in?

Useful environment details include OS, Node version, package manager, Orbit version, install method, browser, and whether you were using the CLI, web UI, Docker runtime, MCP, or an agent.

## Feature Requests

A good feature request describes the workflow before the solution:

- Who needs this?
- What are they trying to do?
- What is awkward, slow, confusing, or impossible today?
- What outcome would make the request feel done?
- Are there examples from another tool, a screenshot, or a rough sketch that clarify the idea?

It is fine to propose a specific design. It is more important to explain the problem and the acceptance criteria so the final implementation can fit Orbit's local-first, agent-first model.

## Working on the code

You need Node 22.16 or newer (24 runs the TypeScript directly) and pnpm.

```bash
git clone https://github.com/brucestarlove/ss-orbit.git
cd ss-orbit
pnpm install --frozen-lockfile
npm run verify
```

`npm run verify` is the check before a change: the types (the server and `web/`), lint (ESLint and the React Compiler's check that every component compiles), no em or en dashes in copy (`npm run lint:copy`), the web app's build (some tests read its page), the tests (vitest), the docs agents read naming only real commands (`scripts/lint-docs.mjs`), and the contract fixtures, which record every answer Orbit gives so a change shows. A change to an answer made on purpose is re-recorded with `node test/contract/run.mjs --update` and said in the pull request.

The browser suite is Playwright, on Chromium and WebKit: `npx playwright install chromium webkit` once, then `npm run test:e2e` (or `npm run test:e2e:chromium` while you work). It builds the web editions first.

[Architecture](docs/ARCHITECTURE.md) is the map: where the code lives, the contracts, and what each part promises. Tests sit beside the code's layout in `test/<area>/`; a test proves a behaviour someone relies on, and never reads source text to pass.

## Writing a storage adapter

Orbit's core never touches a database: it talks to the **storage port**, `OrbitStore` (and `BlobStore` for images and files) in `src/store/types.ts`, published as `@starlove/orbit/store`. An adapter is a function that returns one. SQLite, IndexedDB and memory ship with Orbit; Postgres, a hosted API or anything else can be yours.

1. **Read the memory adapter** (`src/adapters/memory/`). It is the reference: every rule the port asks for, with nothing in the way.
2. **Read "Writing an adapter"** in [the architecture](docs/ARCHITECTURE.md#writing-an-adapter): six promises (records held your way, `write()` a transaction serialised across processes, `read()` a snapshot, changes delivered after commit to every store over the same data, the port's own checks and error codes, and the suite).
3. **Run the conformance suite** against it. The cases are written once, with no test framework, in `@starlove/orbit/store/conformance`; register them with any runner that has `describe` and `it`:

   ```ts
   import { describe, it } from "vitest";
   import { registerBlobConformance, registerStoreConformance } from "@starlove/orbit/store/conformance";
   import { openPostgresStore } from "./postgres-store.ts";

   registerStoreConformance({ describe, it }, "postgres", async () => {
     const schema = await makeScratchSchema();
     return {
       // Each open() is another store over the same data, as a second process would have.
       open: () => openPostgresStore({ schema }),
       dispose: () => dropSchema(schema)
     };
   });
   registerBlobConformance({ describe, it }, "postgres blobs", () => openPostgresBlobStore({ schema: scratchSchema() }));
   ```

   In a browser or a plain script, `runStoreConformance(factory)` runs the same cases and resolves to a result per case. `e2e/store-conformance.spec.mjs` does that for the IndexedDB adapter in real Chromium and WebKit.

4. **Check the suite bites** on your adapter: break it on purpose and watch the right case fail. `test/store/mutants-memory.test.ts` is the pattern: each mutant is one mistake an adapter could make (a lock let go early, a number counted instead of computed, `%` taken as a wildcard), edited into a copy of the adapter, and named beside the case that must catch it. Copy the list, point it at your files.
5. **Hand it to Orbit:** `createOrbit({ store, blobs })` (`@starlove/orbit`) gives the core over your store, and its `client(actor)` is the same `OrbitClient` the CLI, MCP and the web app use.

What the suite can't see is yours to prove: how your database behaves with two processes, a full disk or a lock held elsewhere. `test/adapters/` shows how the shipped adapters do it.

## Pull Requests

Open an issue before starting substantial work so the scope can be discussed. Keep a pull request to one change, with `npm run verify` green and, for a screen, a screenshot at 1280 and 390 wide in both themes.
