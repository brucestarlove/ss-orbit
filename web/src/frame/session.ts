// Whether the host's session has ended: Orbit's API answered 401, which only a
// host with accounts does (Orbit alone has no sign-in). The web app's client
// reports every answer here; the frame's code listens and offers Sign in
// again, and the app stays quiet about the refusals until a request answers.

let ended = false;
const listeners = new Set<() => void>();

/** An answer from Orbit's API: a 401 says the session ended (each one, to every listener); any success, that it's back. */
export function noteAnswer(status: number): void {
  if (status === 401) {
    ended = true;
    for (const listener of listeners) listener();
  } else if (status >= 200 && status < 400) {
    ended = false;
  }
}

/** Whether the last answer said the session ended. */
export function sessionEnded(): boolean {
  return ended;
}

/** Hears each 401; returns the stop. */
export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
