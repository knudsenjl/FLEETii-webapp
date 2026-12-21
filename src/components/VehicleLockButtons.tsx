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
  /** Minimum button height in px: 52 on phone (default), 48 in the desktop panel. */
  minHeight?: 48 | 52;
}

/**
 * The two lock buttons. The car's real lock state can't be known (it can be
 * locked or unlocked outside the app), so the buttons always look the same
 * and never show a "Låst"/"Låst op" status: navy (brand-600) fill, white
 * label, padlock glyph before it. Disabled: grey fill (brand-200) with
 * brand-500 text, aria-disabled. Laid out as two equal columns, 10 px apart.
 */
export function VehicleLockButtons({
  onLock,
  onUnlock,
  disabled = false,
  busy = null,
  confirmationMessage = null,
  minHeight = 52,
}: VehicleLockButtonsProps) {
  const inert = disabled || busy !== null;
  const buttonClass = `flex w-full items-center justify-center gap-2 rounded-[14px] px-3 text-base font-semibold ${
    minHeight === 48 ? "min-h-12" : "min-h-[52px]"
  } ${disabled ? "cursor-not-allowed bg-brand-200 text-brand-500" : "bg-brand-600 text-white"}`;

  return (
    <div className="relative grid grid-cols-2 gap-[10px]">
      <button type="button" aria-disabled={inert} onClick={() => !inert && onLock()} className={buttonClass}>
        <PadlockGlyph locked className="h-5 w-5" />
        {busy === "lock" ? "Låser…" : "Lås"}
      </button>
      <button type="button" aria-disabled={inert} onClick={() => !inert && onUnlock()} className={buttonClass}>
        <PadlockGlyph locked={false} className="h-5 w-5" />
        {busy === "unlock" ? "Låser op…" : "Lås op"}
      </button>
      <InlinePopup visible={Boolean(confirmationMessage)} message={confirmationMessage} position="top" />
    </div>
  );
}
