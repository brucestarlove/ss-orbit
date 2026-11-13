// What the mutant suites share: an adapter's source copied with one mistake in
// it, and the conformance suite run against the copy. Each mutant is one
// mistake an adapter could make; the case named beside it must fail on it,
// which proves that case bites. The real source is never touched: `src/` is
// copied under .tmp/mutants/, edited there, and imported from there.

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { blobConformanceCases, runStoreConformance, storeConformanceCases } from "../../src/store/conformance.ts";
import type { StoreHarnessFactory } from "../../src/store/conformance.ts";
import type { BlobStore } from "../../src/store/types.ts";

export interface Mutant {
  name: string;
  /** The file to edit, relative to `src/` (`adapters/sqlite/board.ts`). */
  file: string;
  /** Text to find, exactly once, and what it becomes; applied in order. */
  edits: [string, string][];
  /** The conformance case that must fail on this mutant. */
  caughtBy: string;
}

const ROOT = resolve(import.meta.dirname, "..", "..");
const WORK = join(ROOT, ".tmp", "mutants", String(process.pid));

export const caseNames = new Set([...storeConformanceCases, ...blobConformanceCases].map((testCase) => testCase.name));

/** Copies `src/` into its own folder with `mutant`'s edits applied; returns the copy's `src/`. */
export function mutate(label: string, mutant: Pick<Mutant, "file" | "edits"> | null): string {
  const dir = join(WORK, label);
  const src = join(dir, "src");
  if (!existsSync(src)) {
    mkdirSync(dir, { recursive: true });
    cpSync(join(ROOT, "src"), src, { recursive: true });
  }
  if (mutant) {
    const path = join(src, mutant.file);
    let text = readFileSync(path, "utf8");
    for (const [from, to] of mutant.edits) {
      const count = text.split(from).length - 1;
      if (count !== 1) throw new Error(`${label}: expected ${JSON.stringify(from)} once in ${mutant.file}, found it ${String(count)} times`);
      text = text.replace(from, () => to);
    }
    writeFileSync(path, text);
  }
  return src;
}

export async function load<T>(src: string, entry: string): Promise<T> {
  return (await import(pathToFileURL(join(src, entry)).href)) as T;
}

/** The names of the cases that fail: every case, or only `only`. */
export async function failingCases(
  harness: StoreHarnessFactory,
  blobs: (() => Promise<BlobStore> | BlobStore) | null,
  only?: string
): Promise<string[]> {
  const isBlobCase = blobConformanceCases.some((testCase) => testCase.name === only);
  const failed: string[] = [];
  if (!isBlobCase) {
    const results = await runStoreConformance(harness, only ? { only: [only] } : {});
    failed.push(...results.filter((result) => !result.ok).map((result) => result.name));
  }
  if (blobs && (!only || isBlobCase)) {
    for (const testCase of blobConformanceCases) {
      if (only && testCase.name !== only) continue;
      try {
        await testCase.run(await blobs());
      } catch {
        failed.push(testCase.name);
      }
    }
  }
  return failed;
}

export function cleanUp(): void {
  rmSync(WORK, { recursive: true, force: true });
}

/** MUTANT_REPORT=<file> runs every case on each mutant and appends what failed to the file. */
export const reportFile = process.env.MUTANT_REPORT ?? "";

export function report(index: number, mutant: Mutant, failed: string[]): void {
  if (reportFile) appendFileSync(reportFile, `MUTANT ${String(index + 1)} | ${mutant.name} | ${String(failed.length)} cases | ${failed.join(" / ")}\n`);
}
