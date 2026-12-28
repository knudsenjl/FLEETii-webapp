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
//
// Dialog semantics (code review 2026-12-27, UI rules): role="dialog" +
// aria-modal, focus moves into the card when it opens and back to where it
// was when it closes, Tab stays inside the card, and Escape calls
// `onDismiss` when the caller gives one (useDismiss: only the topmost
// pop-up closes).
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PHONE_FRAME_ID } from "./PageShell";
import { useDismiss } from "../hooks/useDismiss";

/** What Tab can land on inside the card. */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  children: ReactNode;
  /** Escape closes the dialog through this (e.g. ConfirmDialog's Fortryd). Leave it out for a dialog that must be answered with its own buttons. */
  onDismiss?: () => void;
}

/** Centered white-card modal over a dimmed backdrop, with dialog semantics (see the file comment). No close button and no dismiss-on-backdrop-click: callers own the actions via their own content. */
export function Modal({ children, onDismiss }: ModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  useDismiss(true, onDismiss);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const card = cardRef.current;
    const first = card?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? card)?.focus();
    return () => previouslyFocused?.focus();
  }, []);

  /** Keeps Tab/Shift+Tab inside the card. */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !cardRef.current) return;
    const focusable = Array.from(cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-900/40 px-4">
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-lg outline-none"
      >
        {children}
      </div>
    </div>
  );
  const frame = typeof document === "undefined" ? null : document.getElementById(PHONE_FRAME_ID);
  return frame ? createPortal(overlay, frame) : overlay;
}
