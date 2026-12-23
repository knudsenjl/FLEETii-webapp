// Shared modal chrome: a dimmed full-screen overlay plus a centered white
// card. This owns no content or behavior of its own — it's the single place
// that defines what a modal *looks like* in this app, so every dialog
// (ConfirmDialog, ProtectedRoute's forbidden notice, etc.) stays visually
// consistent by rendering through this instead of hand-rolling the same
// overlay/card markup.
//
// When a page is drawn in PageShell's phone frame (PC, phone layout), the
// modal is portalled into that frame, so it covers the frame like it would
// cover the phone's screen, not the whole window (2026-12-23); otherwise it
// renders in place as before.
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { PHONE_FRAME_ID } from "./PageShell";

/** Centered white-card modal over a dimmed backdrop. Purely presentational — no close button, no ARIA/focus handling, no dismiss-on-backdrop-click; callers own all behavior via their own content. */
export function Modal({ children }: { children: ReactNode }) {
  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-lg">{children}</div>
    </div>
  );
  const frame = typeof document === "undefined" ? null : document.getElementById(PHONE_FRAME_ID);
  return frame ? createPortal(overlay, frame) : overlay;
}
