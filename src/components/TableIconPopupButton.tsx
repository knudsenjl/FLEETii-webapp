// A small icon button inside a table row that opens a pop-up with a short
// status text on tap (UI rules: tap pop-ups, no hover tooltips). Used in
// VehiclesPage.tsx's fleet table for the low-battery and Startspærre icons
// (user requests 2026-12-23).
//
// Same pop-up technique as VehicleHealthIndicator.tsx, for the same reason:
// the table sits in an overflow-auto wrapper that would clip a normal
// absolute pop-up, so this one is portalled into document.body with
// position: fixed from the button's real coordinates (kept in step on
// scroll/resize while open). Clicks stop propagating, so a tap on the icon or
// the pop-up never also opens the row's vehicle. A second tap, a tap
// elsewhere or Escape closes it. Each button keeps its own open state.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface TableIconPopupButtonProps {
  /** What the button is about, for screen readers (e.g. "Startspærre aktiv"). */
  label: string;
  /** The icon, about 20 px (e.g. <ShieldCheckIcon className="h-5 w-5" />); coloured by the button's grey text colour. */
  icon: ReactNode;
  /** The pop-up's text. */
  message: ReactNode;
}

/** The icon button plus, while open, its pop-up under it, right-aligned to the button. */
export function TableIconPopupButton({ label, icon, message }: TableIconPopupButtonProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [popupPosition, setPopupPosition] = useState<{ top: number; right: number } | null>(null);

  useEffect(() => {
    if (!open) return;

    /** Places the pop-up under the button, right-aligned to it. */
    function updatePosition() {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPopupPosition({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    }
    updatePosition();

    /** Closes on a tap outside this button and its pop-up. */
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (popupRef.current?.contains(target)) return;
      setOpen(false);
    }

    /** Closes on Escape. */
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    // capture: true, since the table's own scrolling div doesn't bubble "scroll" to window.
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="tap-target-44 flex shrink-0 text-brand-500"
      >
        {icon}
      </button>
      {open &&
        popupPosition &&
        createPortal(
          <div
            ref={popupRef}
            role="status"
            // Portals still bubble React events up the component tree (to the table row), so stop them here; a tap inside also closes it.
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
            style={{ position: "fixed", top: popupPosition.top, right: popupPosition.right }}
            className="animate-fade-in z-50 w-max max-w-[240px] rounded-[10px] border border-brand-200 bg-white px-3 py-2 text-[13px] font-medium text-brand-900 shadow-lg"
          >
            {message}
          </div>,
          document.body,
        )}
    </>
  );
}
