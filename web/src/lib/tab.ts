// This tab's id: random, made once per page load, sent with every request
// (`x-orbit-tab`). A person's events record it and the live stream carries it
// back as `change.tab`, so this tab can tell its own writes from everyone
// else's, the person's other tabs and devices included. It is no identity
// and grants nothing. `crypto.getRandomValues`, not `randomUUID`: an Orbit
// reached over plain http on a tailnet is no secure context, and randomUUID
// exists only in one.

function makeTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const tabId: string = makeTabId();
