// Toasts, on ss-ui's Toaster (sonner). One message is said once: a drawer's
// parallel reads failing together would otherwise stack identical toasts. A
// toast with an action (Undo) stays its own.
//
// The library loads after the board paints (./Toasts.tsx), so it stays out of
// the first load. Its Toaster shows only toasts made while it listens, so a
// toast asked for before then waits here until it does.

import type { ExternalToast } from "sonner";

let listening: () => void = () => undefined;
const ready = new Promise<void>((resolve) => {
  listening = resolve;
});

/** Called once the Toaster has mounted and listens: toasts that waited show now. */
export function toasterListening(): void {
  listening();
}

type Kind = "info" | "success" | "warning" | "error" | "removed";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

function show(kind: Kind, message: string, options: { duration?: number; action?: ToastAction } = {}): void {
  const extra: ExternalToast = { duration: options.duration ?? 4000 };
  if (options.action) {
    const action = options.action;
    extra.action = { label: action.label, onClick: () => action.onClick() };
  } else {
    extra.id = `${kind}:${message}`;
  }
  void ready
    .then(() => import("sonner"))
    .then(({ toast: sonner }) => {
      switch (kind) {
        case "info":
          sonner.info(message, extra);
          break;
        case "success":
          sonner.success(message, extra);
          break;
        case "warning":
          sonner.warning(message, extra);
          break;
        case "error":
          sonner.error(message, extra);
          break;
        case "removed":
          sonner(message, extra);
          break;
      }
    });
}

export const toast = {
  info: (message: string, options?: { duration?: number; action?: ToastAction }) => show("info", message, options),
  success: (message: string, options?: { duration?: number; action?: ToastAction }) => show("success", message, options),
  warning: (message: string, options?: { duration?: number; action?: ToastAction }) => show("warning", message, options),
  error: (message: string, options?: { duration?: number; action?: ToastAction }) => show("error", message, options),
  removed: (message: string, options?: { duration?: number; action?: ToastAction }) => show("removed", message, options)
};

/** The words of a refusal: Orbit's own message when it gave one. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Request failed";
}

export function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
