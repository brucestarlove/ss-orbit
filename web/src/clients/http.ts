// The full edition: the Orbit that served this page, over HTTP. Every answer
// is reported to the session's watch, so a host's ended session (a 401) can
// be said once, with Sign in again, instead of as each refusal.

import { createHttpClient } from "../../../src/client/http.ts";
import type { OrbitClient } from "../../../src/client/types.ts";
import { noteAnswer } from "../frame/session.ts";

const watched: typeof fetch = (input, init) =>
  fetch(input, init).then((response) => {
    noteAnswer(response.status);
    return response;
  });

export function openClient(): Promise<OrbitClient> {
  return Promise.resolve(createHttpClient({ baseUrl: location.origin, fetch: watched }));
}
