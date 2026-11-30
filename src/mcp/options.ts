/**
 * What every MCP transport is given, in a module of its own: the HTTP app's
 * public types (`@starlove/orbit/http`) reach it, and a module that imports the
 * MCP SDK would bring the SDK's own types, which name Node's `Buffer`, into
 * every consumer that type-checks Orbit's exports.
 */
export interface McpServerOptions {
  /** The package's version, for the server's info. */
  version: string;
  /** The agent guide's text (docs/AGENT_GUIDE.md), read when an agent asks for it. */
  guide: () => string | Promise<string>;
}
