// Counts the SQLite statements an Orbit process runs, for
// scripts/bench/statement-counts.mjs. Loaded with --import before Orbit, so
// it wraps node:sqlite's own classes: every prepare, every exec and every
// execution of a prepared statement (run, get, all, iterate) is counted, with
// its SQL.
//
// SIGUSR2 writes the counts since the last signal to TRACE_SQL_OUT as JSON and
// starts counting again, so a driver can bracket one request between two
// signals. An in-process bench imports it first and calls takeCounts().

import { writeFileSync } from "node:fs";
import { DatabaseSync, StatementSync } from "node:sqlite";

const out = process.env.TRACE_SQL_OUT;
const sqlOf = new WeakMap();
let window = fresh();

function fresh() {
  return { prepare: 0, exec: 0, executions: 0, bySql: new Map() };
}

const squash = (sql) => String(sql).replace(/\s+/g, " ").trim();

function note(kind, sql) {
  const key = `${kind} ${squash(sql)}`;
  window.bySql.set(key, (window.bySql.get(key) || 0) + 1);
}

const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function tracedPrepare(sql, ...rest) {
  window.prepare += 1;
  const statement = prepare.call(this, sql, ...rest);
  sqlOf.set(statement, sql);
  return statement;
};

const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function tracedExec(sql) {
  window.exec += 1;
  note("exec", sql);
  return exec.call(this, sql);
};

for (const method of ["run", "get", "all", "iterate"]) {
  const original = StatementSync.prototype[method];
  StatementSync.prototype[method] = function tracedExecution(...args) {
    window.executions += 1;
    note(method, sqlOf.get(this) ?? "?");
    return original.apply(this, args);
  };
}

/** The counts since the last call (or since loading), and a fresh window. For a bench in the same process. */
export function takeCounts() {
  const done = window;
  window = fresh();
  return {
    prepare: done.prepare,
    exec: done.exec,
    executions: done.executions,
    statements: [...done.bySql].map(([sql, count]) => ({ count, sql })).sort((a, b) => b.count - a.count)
  };
}

process.on("SIGUSR2", () => {
  const done = takeCounts();
  if (!out) return;
  writeFileSync(out, JSON.stringify(done, null, 2));
});
