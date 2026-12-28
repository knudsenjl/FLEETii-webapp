// Escape closes the topmost open pop-up or dialog (code review 2026-12-27,
// UI rules: "closes on a second tap on the icon, a tap outside, or
// Escape"). Every open pop-up registers its close function here while it is
// open; Escape runs only the most recently opened one, so a ConfirmDialog
// opened from inside a menu closes alone and the menu stays.
import { useEffect, useRef } from "react";

/** Close functions of the open pop-ups, oldest first (the last one is on top). */
const openStack: { current: () => void }[] = [];

/** One document-level listener for all of them, added while the stack has entries. */
function handleKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || openStack.length === 0) return;
  event.preventDefault();
  event.stopPropagation();
  openStack[openStack.length - 1].current();
}

/**
 * While `active` is true, Escape calls `onDismiss` (when this pop-up is the
 * topmost). Pass active false, or no onDismiss, for a pop-up that must not
 * close right now (e.g. a dialog with a request in flight).
 */
export function useDismiss(active: boolean, onDismiss: (() => void) | undefined): void {
  const handlerRef = useRef<() => void>(() => {});
  handlerRef.current = onDismiss ?? (() => {});
  const enabled = active && Boolean(onDismiss);

  useEffect(() => {
    if (!enabled) return;
    const entry = { current: () => handlerRef.current() };
    openStack.push(entry);
    if (openStack.length === 1) document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      const index = openStack.indexOf(entry);
      if (index !== -1) openStack.splice(index, 1);
      if (openStack.length === 0) document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [enabled]);
}
