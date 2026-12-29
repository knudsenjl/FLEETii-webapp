// Catches a crash while React renders the app (2026-12-05). Without it, an
// exception during render left a blank white page and nobody heard about
// it. Now the crash is reported to support (reportClientError) and the user
// sees a short Danish message with a reload button. Wraps <App /> in main.tsx.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "../lib/reportClientError";
import { isReloadUnderWay, isStaleChunkError, reloadOnceForNewBuild } from "../lib/staleChunkReload";

type Props = { children: ReactNode };
type State = { crashed: boolean };

/** Top-level error boundary: report the render crash, then show a reload prompt instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { crashed: false };

  /** Switches to the fallback view on the next render. */
  static getDerivedStateFromError(): State {
    return { crashed: true };
  }

  /**
   * Sends the crash (message, first stack lines, component stack) to support.
   * A page file that no longer exists after a deploy is not a crash: reload
   * once to get the new build instead (see staleChunkReload.ts).
   */
  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isStaleChunkError(error) && reloadOnceForNewBuild()) return;
    reportClientError("render", error.message || String(error), {
      stack: error.stack?.split("\n").slice(0, 6).join("\n"),
      componentStack: info.componentStack?.split("\n").slice(0, 8).join("\n"),
    });
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    // Our own reload for a new build has started: nothing was sent to support, so don't flash the error text.
    if (isReloadUnderWay()) return null;
    return (
      <div className="flex h-svh flex-col items-center justify-center gap-4 bg-brand-50 px-6 text-center">
        <p className="text-lg font-semibold text-brand-900">Der opstod en fejl</p>
        <p className="max-w-sm text-sm text-brand-700">Fejlen er sendt til FLEETii support. Genindlæs siden for at fortsætte.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
        >
          Genindlæs siden
        </button>
      </div>
    );
  }
}
