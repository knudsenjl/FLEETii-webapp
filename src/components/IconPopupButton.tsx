// A 44×44 icon button that opens a small pop-up under itself on tap — the
// tap replacement for a hover tooltip (UI rules: no hover/title tooltips).
// Used for the online and startspærre icons on BookingDetailsPage
// (doc/reservationsdetaljer.md §3). Controlled: the page keeps which pop-up
// is open, so only one is open at a time. A second tap on the button, a tap
// anywhere else, or Escape closes it.
import { useEffect, useRef, type ReactNode } from "react";
import { useClickOutside } from "../hooks/useClickOutside";

interface IconPopupButtonProps {
  /** What the button is about, for screen readers (e.g. "Forbindelse"). */
  label: string;
  /** The 22 px icon, e.g. <WifiIcon />. */
  icon: ReactNode;
  /** Icon colour: "neutral" brand-500, "accent" accent-600 (all well), "problem" red-700 (needs attention). */
  tone?: "neutral" | "accent" | "problem";
  /** The pop-up's text. */
  message: ReactNode;
  /** Whether the pop-up is open. */
  open: boolean;
  /** Called on a tap on the button (open it, or close it when it is open). */
  onToggle: () => void;
  /** Called on a tap elsewhere or Escape while open. */
  onClose: () => void;
}

const TONE_CLASS = {
  neutral: "text-brand-500",
  accent: "text-accent-600",
  problem: "text-red-700",
} as const;

/** The icon button plus, while open, its pop-up card under it, right-aligned to the button. */
export function IconPopupButton({ label, icon, tone = "neutral", message, open, onToggle, onClose }: IconPopupButtonProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapperRef, open, onClose, "pointerdown");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={onToggle}
        className={`-m-[11px] flex h-11 w-11 items-center justify-center rounded-full ${TONE_CLASS[tone]}`}
      >
        {icon}
      </button>
      {open && (
        <div
          role="status"
          className="animate-fade-in absolute top-full right-0 z-30 mt-3 w-max max-w-[240px] rounded-[10px] border border-brand-200 bg-white px-3 py-2 text-[13px] font-medium text-brand-900 shadow-lg"
        >
          {message}
        </div>
      )}
    </div>
  );
}
