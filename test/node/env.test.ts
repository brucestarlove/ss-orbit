// readEnv, the one place Orbit reads its environment: ORBIT_MODE with a typo
// is refused by name (it would quietly point an agent at the wrong Orbit),
// and `orbit run` listens on 127.0.0.1 unless HOST or ORBIT_HOST names
// another address, since the API has no accounts.

import { describe, expect, it } from "vitest";
import { readEnv } from "../../src/node/env.ts";

const base = { HOME: "/nonexistent-home", DATA_DIR: "/nonexistent-data" };

describe("readEnv", () => {
  it.each(["remot", "remote-ish", "locale", "https", "true"])("refuses ORBIT_MODE=%j by name", (mode) => {
    expect(() => readEnv({ ...base, ORBIT_MODE: mode })).toThrow(`Unsupported ORBIT_MODE: ${mode}`);
  });

  it.each([
    [undefined, "local"],
    ["", "local"],
    ["LOCAL", "local"],
    ["remote", "remote"],
    [" http ", "remote"]
  ])("reads ORBIT_MODE=%j as %s", (mode, expected) => {
    const env = readEnv({ ...base, ...(mode === undefined ? {} : { ORBIT_MODE: mode }) });
    expect(env.mode).toBe(expected);
  });

  it("listens on 127.0.0.1 unless HOST or ORBIT_HOST names another address", () => {
    expect(readEnv(base).host).toBe("127.0.0.1");
    expect(readEnv({ ...base, HOST: "  " }).host, "a blank HOST").toBe("127.0.0.1");
    expect(readEnv({ ...base, ORBIT_HOST: "0.0.0.0" }).host).toBe("0.0.0.0");
    expect(readEnv({ ...base, HOST: "100.64.0.7", ORBIT_HOST: "0.0.0.0" }).host).toBe("100.64.0.7");
  });
});
