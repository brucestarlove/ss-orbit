// @vitest-environment jsdom
// The account menu shows a host's links only when each is the page's own
// origin or https:, so a host's mistake can't send a person (or Sign out's
// CSRF fields) to javascript:, data: or a plain http: page elsewhere. A link
// it drops leaves out its item; a sign-out it drops leaves out the form.

// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the build's globals, a script file with nothing to import
/// <reference path="../../web/src/env.d.ts" />
import { cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrbitHost } from "../../src/core/bootstrap.ts";

vi.hoisted(() => {
  Object.assign(globalThis, { __ORBIT_EDITION__: "full", __ORBIT_VERSION__: "test" });
});

// The component, loaded by path: this project's own typecheck has no JSX (web/tsconfig.json checks it).
const MENU = "../../web/src/account/AccountMenu.tsx";
const { AccountMenuFor } = (await import(MENU)) as { AccountMenuFor: ComponentType<{ host: OrbitHost }> };

afterEach(() => {
  cleanup();
});

/** The open menu's links (resolved) and its sign-out form's target, if any. */
function openMenu(host: OrbitHost): { links: string[]; signOut: string | null } {
  const view = render(createElement(AccountMenuFor, { host }));
  const button = view.container.querySelector<HTMLButtonElement>("#accountMenuBtn");
  expect(button).not.toBeNull();
  if (button) fireEvent.click(button);
  const flyout = view.container.querySelector("#accountFlyout");
  expect(flyout?.hasAttribute("hidden")).toBe(false);
  const links = [...(flyout?.querySelectorAll("a") ?? [])].map((link) => link.href);
  const form = flyout?.querySelector("form") ?? null;
  return { links, signOut: form ? form.action : null };
}

const resolved = (value: string): string => new URL(value, location.href).href;

describe("the account menu's links from the host", () => {
  it("keeps a same-origin path and an https: address on another origin", () => {
    const shown = openMenu({
      account: { name: "Alice" },
      account_url: "/account",
      upgrade_url: "https://billing.example/upgrade",
      help_url: `${location.origin}/help`,
      sign_out: { url: "/auth/logout", fields: { csrf: "made-up" } }
    });
    expect(shown.links).toEqual([resolved("/account"), "https://billing.example/upgrade", resolved("/help")]);
    expect(shown.signOut).toBe(resolved("/auth/logout"));
  });

  it.each([["javascript:alert(1)"], [" JavaScript:alert(1)"], ["data:text/html,<p>hi</p>"], ["http://other.example/account"], ["//other.example/account"], ["ftp://other.example/"]])("drops %j, and a sign-out posting there", (value) => {
    // The control: one good link, so a menu that showed nothing at all can't pass.
    const shown = openMenu({ account: { name: "Alice" }, account_url: value, upgrade_url: value, help_url: "https://help.example/", sign_out: { url: value, fields: { csrf: "made-up" } } });
    expect(shown.links).toEqual(["https://help.example/"]);
    expect(shown.signOut).toBeNull();
  });
});

describe("the account menu on a page with no origin of its own", () => {
  it("drops javascript: and data: there too (a file: page's origin is \"null\", as theirs is)", () => {
    const dom = (globalThis as unknown as { jsdom: { reconfigure(options: { url: string }): void } }).jsdom;
    const before = location.href;
    dom.reconfigure({ url: "file:///orbit/index.html" });
    try {
      expect(location.origin).toBe("null");
      const shown = openMenu({ account: { name: "Alice" }, account_url: "javascript:alert(1)", upgrade_url: "data:text/html,<p>hi</p>", help_url: "https://help.example/", sign_out: { url: "javascript:alert(2)", fields: { csrf: "made-up" } } });
      expect(shown.links).toEqual(["https://help.example/"]);
      expect(shown.signOut).toBeNull();
    } finally {
      dom.reconfigure({ url: before });
    }
  });
});
