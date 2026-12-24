// Lås / Lås op as two identical buttons (Reservationsdetaljer redesign, see
// doc/reservationsdetaljer.md §1.4). Props only: the caller decides what
// each tap does and when the pair is disabled.
import { InlinePopup } from "./InlinePopup";
import { PadlockGlyph } from "./PadlockGlyph";

interface VehicleLockButtonsProps {
  /** Called on a tap on "Lås". Ignored while disabled or busy. */
  onLock: () => void;
  /** Called on a tap on "Lås op". Ignored while disabled or busy. */
  onUnlock: () => void;
  /** Greys out both buttons (e.g. before the booking starts, or vehicle offline). They stay focusable and report aria-disabled. */
  disabled?: boolean;
  /** Which command is in flight, if any: its label changes to "Låser…"/"Låser op…" and both buttons ignore taps until it settles. */
  busy?: "lock" | "unlock" | null;
  /** Short message shown in a pop-up above the buttons, e.g. right after a successful command. Hidden when null. */
  confirmationMessage?: string | null;
}

/**
 * The two lock buttons. The car's real lock state can't be known (it can be
 * locked or unlocked outside the app), so the buttons always look the same
 * and never show a "Låst"/"Låst op" status: navy (brand-600) fill, white
 * label, padlock glyph before it. Same size and font as every other button
 * (Button `pill`: 44 px high, fully rounded, text-xs semibold; user request
 * 2026-12-24), so the pair no longer stands out from the rest of the footer. Disabled: grey fill (brand-200) with
 * brand-500 text, aria-disabled. Laid out as two equal columns, 10 px apart.
 */
export function VehicleLockButtons({
  onLock,
  onUnlock,
  disabled = false,
  busy = null,
  confirmationMessage = null,
}: VehicleLockButtonsProps) {
  const inert = disabled || busy !== null;
  const buttonClass = `flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
    disabled ? "cursor-not-allowed border-brand-200 bg-brand-200 text-brand-500" : "border-brand-600 bg-brand-600 text-white"
  }`;

  return (
    <div className="relative grid grid-cols-2 gap-[10px]">
      <button type="button" aria-disabled={inert} onClick={() => !inert && onLock()} className={buttonClass}>
        <PadlockGlyph locked className="h-4 w-4" />
        {busy === "lock" ? "Låser…" : "Lås"}
      </button>
      <button type="button" aria-disabled={inert} onClick={() => !inert && onUnlock()} className={buttonClass}>
        <PadlockGlyph locked={false} className="h-4 w-4" />
        {busy === "unlock" ? "Låser op…" : "Lås op"}
      </button>
      <InlinePopup visible={Boolean(confirmationMessage)} message={confirmationMessage} position="top" />
    </div>
  );
}
