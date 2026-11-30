// The account menu: shown only where a host with accounts gives its links in
// the bootstrap (OrbitHost), absent on a computer and in the browser edition.
// Who is signed in, the host's account page, more room, help, and signing
// out (a form the host checks, so it works without this app's help).

import { useLayoutEffect, useRef, useState } from "react";
import type { OrbitHost } from "../../../src/core/bootstrap.ts";
import { safeLink } from "../lib/host-link.ts";
import { fitToViewport, useOutsideClick } from "../ui/outside.ts";

/** The account menu, for a host that signs people in; the top bar loads it on demand (Topbar.tsx). */
export function AccountMenuFor({ host }: { host: OrbitHost }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  useOutsideClick((target) => Boolean(target && root.current?.contains(target)), () => setOpen(false), open);

  useLayoutEffect(() => {
    if (!open) return;
    const fit = (): void => fitToViewport(flyout.current);
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [open]);

  const name = host.account.name || "Account";
  return (
    <div
      className="topbar-menu account-menu"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // The workspace's own Escape closes the drawer; this one closes only the menu.
        event.preventDefault();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        id="accountMenuBtn"
        className="topbar-btn topbar-ctl-shrink"
        data-variant="translucent"
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="accountFlyout"
        aria-label={`Account: ${name}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0116 0" />
        </svg>
        <span className="topbar-btn-label">Account</span>
      </button>
      <div ref={flyout} id="accountFlyout" className="menu-flyout menu-flyout--align-end" hidden={!open}>
        {open ? <AccountMenuBody host={host} name={name} /> : null}
      </div>
    </div>
  );
}

function AccountMenuBody({ host, name }: { host: OrbitHost; name: string }) {
  const accountUrl = safeLink(host.account_url);
  const upgradeUrl = safeLink(host.upgrade_url);
  const helpUrl = safeLink(host.help_url);
  const signOutUrl = safeLink(host.sign_out?.url);
  return (
    <>
      <div className="menu-flyout-head">
        <span>Account</span>
      </div>
      <div className="menu-flyout-list">
        <p className="account-menu-who">
          <strong>{name}</strong>
          {host.account.detail ? <span className="account-menu-detail">{host.account.detail}</span> : null}
        </p>
        {accountUrl ? (
          <a className="menu-flyout-item" href={accountUrl}>
            Your account, agents and data
          </a>
        ) : null}
        {upgradeUrl ? (
          <a className="menu-flyout-item" href={upgradeUrl}>
            Get more room
          </a>
        ) : null}
        {helpUrl ? (
          <a className="menu-flyout-item" href={helpUrl} target="_blank" rel="noopener noreferrer">
            Help
          </a>
        ) : null}
        {signOutUrl ? (
          <form method="post" action={signOutUrl} className="account-menu-signout">
            {Object.entries(host.sign_out?.fields ?? {}).map(([field, value]) => (
              <input key={field} type="hidden" name={field} value={value} />
            ))}
            <button type="submit" className="menu-flyout-item" data-variant="menu-item">
              Sign out
            </button>
          </form>
        ) : null}
      </div>
    </>
  );
}
