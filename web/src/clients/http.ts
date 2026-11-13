// The full edition: the Orbit that served this page, over HTTP.

import { createHttpClient } from "../../../src/client/http.ts";
import type { OrbitClient } from "../../../src/client/types.ts";

export function openClient(): Promise<OrbitClient> {
  return Promise.resolve(createHttpClient({ baseUrl: location.origin }));
}
