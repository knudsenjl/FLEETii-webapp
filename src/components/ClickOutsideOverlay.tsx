import { useDismiss } from "../hooks/useDismiss";

/** A full-screen invisible layer that closes an open popover/menu when
 * clicked outside it — previously hand-copied across 7 call sites, plus
 * FieldInfoButton.tsx's own identical inline copy. Escape closes it too
 * (useDismiss, code review 2026-12-27), so every popup built on this
 * overlay gets the UI rules' Escape close at once. */
export function ClickOutsideOverlay({ onClick }: { onClick: () => void }) {
  useDismiss(true, onClick);
  return <div className="fixed inset-0 z-10" onClick={onClick} />;
}
