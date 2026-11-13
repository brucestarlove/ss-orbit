#!/usr/bin/env node
// Every component and hook in web/ compiles with the React Compiler. The
// compiler skips a function it can't handle (a default in its parameters, a
// try with finally, a try around a conditional value) without a word, and
// the app then redraws that component in full each time; ESLint doesn't say
// so either. This runs the compiler over each file and fails on any skip.

import { transformAsync } from "@babel/core";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) files.push(path);
  }
};
walk(join(root, "web", "src"));

let compiled = 0;
const skipped = [];
for (const file of files) {
  await transformAsync(readFileSync(file, "utf8"), {
    filename: file,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript", "jsx"] },
    plugins: [
      [
        "babel-plugin-react-compiler",
        {
          panicThreshold: "none",
          logger: {
            logEvent(_name, event) {
              if (event.kind === "CompileSuccess") compiled += 1;
              else if (event.kind === "CompileError" || event.kind === "PipelineError") {
                const reason = event.detail?.reason ?? event.detail?.options?.reason ?? JSON.stringify(event.detail ?? event.data ?? "");
                skipped.push(`${relative(root, file)}:${event.fnLoc?.start?.line ?? "?"} ${String(reason).slice(0, 200)}`);
              }
            }
          }
        }
      ]
    ]
  });
}
if (skipped.length) {
  console.error(`The React Compiler skipped ${skipped.length} function(s):\n${skipped.join("\n")}`);
  process.exit(1);
}
console.log(`react-compiler-check: ${compiled} components and hooks compiled, none skipped`);
