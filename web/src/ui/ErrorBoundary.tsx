// Catches what a part of the app throws while drawing, so one card (a
// description deeper than the renderer allows, say) can't take the whole
// app down with it: that part shows its fallback instead.

import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

interface Props {
  /** What to show in place of the children once they have thrown. */
  fallback: ReactNode;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Orbit couldn't draw part of the page:", error, info.componentStack);
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The whole workspace's fallback: one plain line and a way back. */
export function WorkspaceFailed() {
  return (
    <div className="workspace-failed" role="alert">
      <p>Orbit hit a problem drawing this page. Your boards are saved.</p>
      <button type="button" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>
  );
}
