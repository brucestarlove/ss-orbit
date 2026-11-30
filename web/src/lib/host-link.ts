/**
 * A host's link as the app may use it: the page's own origin or https:, else null. The links come
 * from the host's code, so this guards against its mistakes: a javascript: or data: address, or a
 * plain http: page elsewhere that Sign out would post the host's CSRF fields to.
 */
export function safeLink(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, location.href);
    // An opaque origin ("null": a file: page, a sandboxed frame) matches every other opaque one, javascript: included.
    return (url.origin !== "null" && url.origin === location.origin) || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
