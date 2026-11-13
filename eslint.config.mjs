// Lint rules for the whole tree. TypeScript files get typescript-eslint's
// strict, type-aware rules: the async storage port makes a forgotten `await`
// easy to write, and no-floating-promises catches it. JavaScript files get
// ESLint's recommended rules.

import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// The core may not reach for Node, a database or a transport: it runs in the
// browser too, over whatever storage it is given (docs/ARCHITECTURE.md).
const coreBoundary = [
  "error",
  {
    patterns: [
      { group: ["node:*"], message: "The core runs anywhere: Node's modules belong in src/node or an adapter." },
      { group: ["**/adapters/**", "**/node/**", "**/http/**", "**/client/**", "**/commands/**", "**/mcp-server*", "**/cli/**"], message: "The core sees storage only through the port in src/store/types.ts, and knows no transport." }
    ]
  }
];

export default tseslint.config(
  {
    ignores: [
      "lib/**",
      "dist/**",
      "node_modules/**",
      "sketches/**",
      "docs/**",
      "test/contract/fixtures/**",
      "public/vendor/**",
      "playwright-report/**",
      "test-results/**",
      ".tmp/**",
      // 1.x's old bin and MCP server paths, shipped as they are (each file says why).
      "src/cli/orbit.js",
      "src/mcp-server.js",
    ]
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2024, sourceType: "module" },
    rules: {
      // Browser and Node globals both appear in this tree; TypeScript checks names once a file moves.
      "no-undef": "off",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }]
    }
  },
  {
    // Playwright reads a fixture's dependencies from its first parameter, so a
    // fixture that needs none takes an empty pattern.
    files: ["e2e/**/*.{js,mjs}"],
    rules: { "no-empty-pattern": "off" }
  },
  {
    files: ["**/*.{ts,tsx,mts}"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/switch-exhaustiveness-check": "error"
    }
  },
  {
    files: ["src/core/**/*.{ts,mts}"],
    rules: { "no-restricted-imports": coreBoundary }
  },
  {
    files: ["web/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat["recommended-latest"]],
    rules: {
      // An event handler written as `() => setOpen(false)` is the React idiom.
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }]
    }
  }
);
