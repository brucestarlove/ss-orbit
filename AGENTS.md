# AGENTS.md

Start with `PLAN.md` (its Next section is the current work) and `HANDOFF.md` (permissions and
working rules). `docs/ARCHITECTURE.md` explains how the code fits together; designs are in
`docs/design/`.

- Run `npm run verify` before every commit: it typechecks, lints the code and the copy, runs the
  unit tests, and checks Orbit's answers against the contract fixtures (`test/contract/`).
- Don't write new tests while building. Until a major version is ready to ship, add each test you
  would write as one line under "Later" in `TESTS-TO-WRITE.md`: the behaviour, who relies on it,
  and where it lives. If you change an answer on purpose, re-record the fixtures with
  `npm run test:contract -- --update` and say why in the commit.
- Keep `src/core/` free of Node, databases and transports, so it runs in Node and in a browser tab;
  lint refuses those imports. Storage goes through the port in `src/store/types.ts`, and SQL lives
  only in `src/adapters/sqlite/`.
- The web app is `web/` (React and zustand). The React Compiler memoises it, so write no
  `useMemo`, `useCallback` or `memo`; lint fails on a component the compiler skips.
- Agents use Orbit through one command language: the `orbit` CLI, MCP's `orbit_read` and
  `orbit_write`, and `POST /api/cmd`. Its grammar is `COMMANDS` in `src/commands/index.ts`; help,
  the MCP tool descriptions and `/llms.txt` are generated from it, so add a command there, never in
  a transport. The tool definitions and instructions stay under 2,000 characters.
- What an agent reads or searches never includes a comment hidden from agents or a server path.
  Whether a command reads or writes is decided from its parsed words and its session, never from
  the raw line (`test/commands/safety.test.ts`).
- Comments say why, never history: no plan sections, review rounds, people's names or dates.
- Docs and UI text: plain words, no em dashes, priorities as words (maybe, low, med, high, urgent).
- Never touch a real Orbit's data (`~/.starscape/orbit`, an older Orbit's `~/.orbit`, a server's
  data folder). Test with a throwaway `DATA_DIR` and `HOME`, set per command.
