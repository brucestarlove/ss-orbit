// Node 22 warns "SQLite is an experimental feature and might change
// at any time" when node:sqlite loads, so every orbit command printed it (and
// Node's --trace-warnings hint) to stderr. Orbit's entry points import this
// file first, before anything loads node:sqlite. It drops exactly that one
// warning; every other warning, ExperimentalWarning or not, still prints.
//
// Node emits a warning's event on the next tick, after the module graph that
// loaded node:sqlite has run, so the filter sits on the event: it works
// whether node:sqlite is imported statically or later.

const SQLITE_WARNING = /^SQLite is an experimental feature/;

type Emit = (this: NodeJS.Process, name: string | symbol, ...args: unknown[]) => boolean;

const emit = (process.emit as Emit).bind(process);
(process as { emit: Emit }).emit = function orbitEmit(this: NodeJS.Process, name, ...args) {
  const warning = args[0];
  if (name === "warning" && warning instanceof Error && warning.name === "ExperimentalWarning" && SQLITE_WARNING.test(warning.message)) return false;
  return emit(name, ...args);
};

export {};
