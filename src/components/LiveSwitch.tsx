// The "Live" switch over BookingDetailsPage's map (admins only,
// doc/reservationsdetaljer.md §2): a white pill with the label "Live" and a
// small on/off switch. On = the vehicle's position follows it live.
interface LiveSwitchProps {
  /** Whether Live is on. */
  checked: boolean;
  /** Called with the new value when tapped. */
  onChange: (checked: boolean) => void;
  /** Positioning from the caller, e.g. "absolute top-3 right-3". */
  className?: string;
}

/** The pill-shaped switch (role="switch", 44 px tall touch target). */
export function LiveSwitch({ checked, onChange, className = "" }: LiveSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex min-h-11 items-center gap-2 rounded-full bg-white px-3 text-[13px] font-semibold text-brand-900 shadow-md ${className}`.trim()}
    >
      Live
      <span className={`relative h-5 w-9 rounded-full transition-colors ${checked ? "bg-accent-600" : "bg-brand-200"}`}>
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : ""}`}
        />
      </span>
    </button>
  );
}
