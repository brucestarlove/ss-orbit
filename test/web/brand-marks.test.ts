// @vitest-environment jsdom
// The marks of known sites in Related Links (web/src/quick-menu/brand-marks.ts):
// the set of marks loads as a chunk of its own, only once a link could wear one;
// a known site (and its subdomains) gets its mark once the set has arrived, a
// lookalike host never does, and a set that can't load leaves the planets.

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandMark } from "../../web/src/quick-menu/brand-marks.ts";

type Lookup = (url: string) => BrandMark | null;
type Module = { useBrandMarks: (wanted: boolean) => Lookup };

/** The module afresh: what it has loaded is kept in the module, so each test starts without it. */
async function freshModule(): Promise<Module> {
  vi.resetModules();
  return await import("../../web/src/quick-menu/brand-marks.ts");
}

beforeEach(() => {
  vi.doUnmock("@starlove/ui/brands");
});
afterEach(() => {
  cleanup();
  vi.doUnmock("@starlove/ui/brands");
});

describe("useBrandMarks: nothing is fetched while no link could wear a mark", () => {
  it("the set stays unloaded until a menu wants it, and loads once however many menus want it", async () => {
    const loads = vi.fn();
    vi.doMock("@starlove/ui/brands", () => {
      loads();
      return { brandForUrl: (url: string) => (url.includes("github.com") ? "github" : null), BRANDS: { github: { path: "M0 0h24v24H0z" } } };
    });
    const { useBrandMarks } = await freshModule();

    const quiet = renderHook(() => useBrandMarks(false));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loads, "not wanted: not fetched").not.toHaveBeenCalled();
    expect(quiet.result.current("https://github.com/starlove")).toBeNull();

    const first = renderHook(() => useBrandMarks(true));
    renderHook(() => useBrandMarks(true));
    await waitFor(() => {
      expect(first.result.current("https://github.com/starlove")).toEqual({ slug: "github", path: "M0 0h24v24H0z" });
    });
    expect(loads, "wanted: fetched, and once").toHaveBeenCalledTimes(1);
    expect(quiet.result.current("https://github.com/starlove"), "a menu that didn't ask hears the set arrive too").not.toBeNull();
  });

  it("a menu whose links start to need marks asks then, not before", async () => {
    const loads = vi.fn();
    vi.doMock("@starlove/ui/brands", () => {
      loads();
      return { brandForUrl: () => null, BRANDS: {} };
    });
    const { useBrandMarks } = await freshModule();
    const view = renderHook(({ wanted }) => useBrandMarks(wanted), { initialProps: { wanted: false } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(loads).not.toHaveBeenCalled();
    view.rerender({ wanted: true });
    await waitFor(() => {
      expect(loads).toHaveBeenCalledTimes(1);
    });
  });

  it("a set that can't be fetched leaves the planets, without an error, and isn't asked for again by the same page", async () => {
    const attempts = vi.fn();
    vi.doMock("@starlove/ui/brands", () => {
      attempts();
      throw new Error("offline");
    });
    const { useBrandMarks } = await freshModule();
    const view = renderHook(() => useBrandMarks(true));
    await waitFor(() => {
      expect(attempts).toHaveBeenCalledTimes(1);
    });
    view.rerender();
    renderHook(() => useBrandMarks(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(attempts).toHaveBeenCalledTimes(1);
    expect(view.result.current("https://github.com/starlove")).toBeNull();
  });
});

describe("useBrandMarks: which addresses get a mark, from the shared set", () => {
  it("a known site and its subdomains get their mark once the set has loaded; a lookalike host and an unknown one get none", async () => {
    const { useBrandMarks } = await freshModule();
    const view = renderHook(() => useBrandMarks(true));
    expect(view.result.current("https://github.com/starlove"), "before the set arrives: a planet").toBeNull();

    await waitFor(() => {
      expect(view.result.current("https://github.com/starlove")).not.toBeNull();
    });
    const lookup = view.result.current;
    const github = lookup("https://github.com/starlove");
    expect(github?.slug).toBe("github");
    expect(github?.path, "the mark's path on a 24 px grid").toMatch(/\S/);
    expect(lookup("https://gist.github.com/x/1")?.slug, "a subdomain").toBe("github");
    expect(lookup("https://GitHub.com/x")?.slug, "capitals").toBe("github");
    expect(lookup("https://github.com.evil.example/"), "a lookalike").toBeNull();
    expect(lookup("https://notgithub.com/"), "a host that only ends alike").toBeNull();
    expect(lookup("https://evil.example/github.com"), "the name in the path").toBeNull();
    expect(lookup("https://nothing-known.example/")).toBeNull();
    expect(lookup("not a url")).toBeNull();
    expect(lookup("javascript:alert(1)")).toBeNull();
  });
});
