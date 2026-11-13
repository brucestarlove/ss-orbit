// Every error answer the JSON API gives keeps its code and its status
// through OrbitError: the code is listed, and its kind maps to the status the
// contract fixtures record. A fault (anything not an OrbitError)
// is answered 500 `internal_error`, which is no OrbitError code.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, HTTP_STATUS, OrbitError, isOrbitError } from "../../src/core/errors.ts";
import type { ErrorCode } from "../../src/core/errors.ts";

interface Recorded {
  name: string;
  status: number;
  body: unknown;
}

const fixtures = JSON.parse(readFileSync(join(import.meta.dirname, "..", "contract", "fixtures", "http.json"), "utf8")) as Recorded[];

const isCode = (code: string): code is ErrorCode => Object.hasOwn(ERROR_CODES, code);

function errorAnswers(): { name: string; code: string; status: number }[] {
  return fixtures.flatMap((record) => {
    const body = record.body;
    if (typeof body !== "object" || body === null || !("error" in body) || typeof body.error !== "string") return [];
    return [{ name: record.name, code: body.error, status: record.status }];
  });
}

describe("OrbitError", () => {
  it("answers every recorded error with today's code and status", () => {
    const answers = errorAnswers();
    expect(answers.length).toBeGreaterThan(30);
    const wrong = answers
      .filter((answer) => answer.code !== "internal_error")
      .filter((answer) => !isCode(answer.code) || HTTP_STATUS[ERROR_CODES[answer.code]] !== answer.status)
      .map((answer) => `${answer.name}: ${answer.code} ${String(answer.status)}`);
    expect(wrong).toEqual([]);
    expect(answers.filter((answer) => answer.code === "internal_error").every((answer) => answer.status === 500)).toBe(true);
    expect(isCode("internal_error")).toBe(false);
  });

  it("carries its code, kind, message and cause, and is known by name across copies of Orbit", () => {
    const cause = new Error("SQLITE_BUSY");
    const busy = new OrbitError("storage_busy", { cause });
    expect([busy.code, busy.kind, busy.message, busy.cause]).toEqual(["storage_busy", "unavailable", "storage_busy", cause]);
    expect(new OrbitError("invalid_state", { message: "No lane by that name." }).message).toBe("No lane by that name.");

    const fromAnotherCopy = Object.assign(new Error("ticket_not_found"), { name: "OrbitError", code: "ticket_not_found", kind: "not_found" });
    expect(isOrbitError(fromAnotherCopy)).toBe(true);
    expect(isOrbitError(new Error("ticket_not_found"))).toBe(false);
  });
});
