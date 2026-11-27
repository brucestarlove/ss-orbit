// Putting text on the clipboard. The Clipboard API is missing on a page that
// isn't a secure context (plain http on a LAN, a tailnet or Docker), and a
// frame's permissions can refuse it, so both fall back to a hidden text area
// and the old copy command. Call it straight from the click or key that asked:
// browsers copy only inside a person's gesture.

function copyBySelection(value: string): void {
  const textArea = document.createElement("textarea");
  textArea.value = value;
  textArea.setAttribute("readonly", "");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  const focused = document.activeElement;
  document.body.append(textArea);
  textArea.select();
  // The only way to copy without the Clipboard API.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const copied = document.execCommand("copy");
  textArea.remove();
  if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
  if (!copied) throw new Error("The browser refused to copy");
}

/** Puts text on the clipboard; rejects when neither way could. */
export async function copyText(value: string): Promise<void> {
  // The Clipboard API is missing on pages that aren't a secure context.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Refused (a frame's permissions, a lost gesture): the old way may still copy.
    }
  }
  copyBySelection(value);
}
