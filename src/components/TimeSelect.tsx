// A custom dropdown for picking a time-of-day string from a fixed list of
// options (e.g. 15-minute increments). Built as a plain button + absolutely
// positioned list rather than a native <select> so it can be styled to match
// the rest of the app's inputs consistently across browsers. Since
// 2026-12-23 it matches STACKED_INPUT_CLASS (lib/formStyles.ts): 44 px tall,
// 16 px text, 10 px radius.
import { useEffect, useRef, useState } from "react";
import { useClickOutside } from "../hooks/useClickOutside";
import { useDismiss } from "../hooks/useDismiss";

interface TimeSelectProps {
  /** Currently selected option (shown on the toggle button even if it's not present in `options`). */
  value: string;
  /** The selectable time strings, in display order (e.g. ReservationPage filters these to exclude times that would be invalid). */
  options: string[];
  onChange: (value: string) => void;
  /** When true, the toggle button can't be opened/clicked — matches a native input's `disabled` (e.g. ReservationPage's "Nu" checkbox locking the start time). */
  disabled?: boolean;
}

/** Dropdown time picker: click the button to open/close the list, click an option to select it and close. Closes automatically on an outside click, and scrolls the currently-selected option into view when opened. */
export function TimeSelect({ value, options, onChange, disabled = false }: TimeSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useClickOutside(containerRef, open, () => setOpen(false));
  // Escape closes the list too (UI rules; code review 2026-12-27).
  useDismiss(open, () => setOpen(false));

  useEffect(() => {
    if (!open || !listRef.current) return;
    const selected = listRef.current.querySelector('[data-selected="true"]');
    selected?.scrollIntoView({ block: "center" });
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => !disabled && setOpen((prev) => !prev)}
        disabled={disabled}
        className="min-h-11 w-full rounded-[10px] border border-brand-200 bg-brand-50/60 px-3 text-left text-sm text-brand-900 outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {value}
      </button>
      {open && !disabled && (
        <div
          ref={listRef}
          className="absolute left-0 top-full z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-brand-200 bg-white shadow-lg"
        >
          {options.map((option) => (
            <button
              key={option}
              type="button"
              data-selected={option === value}
              onClick={() => {
                onChange(option);
                setOpen(false);
              }}
              className={`block min-h-11 w-full px-3 text-left text-sm transition ${
                option === value
                  ? "bg-accent-50 font-semibold text-accent-700"
                  : "text-brand-800 hover:bg-brand-50"
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
