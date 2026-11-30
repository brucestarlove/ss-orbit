// The full edition: the Orbit that served this page, over HTTP, at the
// page's own folder: `/` on a computer, `/orbit/` where a host serves Orbit
// under a path, or behind a reverse proxy's path. Every answer is reported
// to the session's watch, so a host's ended session (a 401) can be said
// once, with Sign in again, instead of as each refusal.

import { createHttpClient } from "../../../src/client/http.ts";
import type { OrbitClient } from "../../../src/client/types.ts";
import { noteAnswer } from "../frame/session.ts";
import { tabId } from "../lib/tab.ts";

const watched: typeof fetch = (input, init) =>
  fetch(input, init).then((response) => {
    noteAnswer(response.status);
    return response;
  });

/** The API's base for a page at `href`: its folder, without the trailing slash. */
export function pageBase(href: string): string {
  const folder = new URL("./", href);
  return `${folder.origin}${folder.pathname.replace(/\/+$/, "")}`;
}

export function openClient(): Promise<OrbitClient> {
  return Promise.resolve(createHttpClient({ baseUrl: pageBase(location.href), fetch: watched, tab: tabId }));
}
