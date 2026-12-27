// A titled card holding a scrolling list of rows, in the same
// Reservationsdetaljer look as ActionCard.tsx (white, 1 px brand-100 border,
// 12 px radius, 12×14 px padding, 16 px semibold title). First used for the
// sysadm's "Kunder" card on /admin (user request 2026-12-23), then for every
// list that used to be a table: Kundeadministration, Afdelingsadministration,
// Brugeradministration (+ Systemadministratorer) and Rediger køretøj's
// Afdeling(er) (user request 2026-12-23).
//
// Rows are compact, 28 px, like the tables they replaced (user request
// 2026-12-23: "tighter, like the previous design"), a deliberate exception to
// the 44 px touch-target rule for dense lists. A list with a second text line
// (`twoLine`) has 44 px rows. At most `visibleRows` rows show at once
// (default 5), and the list scrolls inside the card for the rest; "fill"
// instead lets the card take the remaining height of a flex column (a page
// whose main content is the list). The list's height is counted in rem like
// the rows themselves: the app shrinks the root font to 87.5 % on larger
// screens (src/index.css), so a px height would fit an extra row.
//
// Row kinds: ListCardRow (opens something: chevron; or selectable: tinted
// when selected; or plain: neither), ListCardCheckRow (a checkbox at the
// right), ListCardMessage (loading/empty/error). ListCardMeta puts two short
// lines (e.g. a period) at a row's right side. ListCardAddButton is the
// round "+" for headerAction.
import { useRef, type ReactNode } from "react";
import { useScrollMore } from "../hooks/useScrollMore";
import { ChevronRightIcon } from "./LineIcons";
import { ScrollMoreButton } from "./ScrollMoreButton";

/** Row heights in rem: one line (h-7) and two lines (h-11). */
const ROW_HEIGHT_REM = 1.75;
const TWO_LINE_ROW_HEIGHT_REM = 2.75;

interface ListCardProps {
  /** The card's title, e.g. "Kunder". Omitted (with no headerAction): no title row, the list starts at the top of the card (e.g. the fleet list, whose page title already says "Køretøjer"). */
  title?: string;
  /** Optional control right of the title (e.g. a ListCardAddButton). */
  headerAction?: ReactNode;
  /** How many rows show before the list scrolls (default 5), or "fill" to take the remaining height of the parent flex column. */
  visibleRows?: number | "fill";
  /** Rows have a second text line (ListCardRow's sublabel): 44 px rows instead of 28 px. */
  twoLine?: boolean;
  /** The rows: ListCardRow, ListCardCheckRow, or ListCardMessage for loading/empty/error. */
  children: ReactNode;
}

/** The card: title row, then the scrolling list with a hairline between rows. */
export function ListCard({ title, headerAction, visibleRows = 5, twoLine = false, children }: ListCardProps) {
  const fill = visibleRows === "fill";
  const rowRem = twoLine ? TWO_LINE_ROW_HEIGHT_REM : ROW_HEIGHT_REM;
  const hasHeader = Boolean(title || headerAction);
  const listRef = useRef<HTMLUListElement>(null);
  const { canScrollDown, scrollDown, scrollbarWidth } = useScrollMore(listRef);
  return (
    <section className={`flex flex-col gap-2 rounded-xl border border-brand-100 bg-white px-[14px] ${hasHeader ? "py-3" : "overflow-hidden"} ${fill ? "min-h-0 flex-1" : ""}`}>
      {hasHeader && (
        <div className="flex min-h-11 shrink-0 items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold text-brand-900">{title}</h2>}
          {headerAction}
        </div>
      )}
      {/* The list scrolls inside a relative wrapper that also holds the floating "Rul ned" button (user request 2026-12-27; see useScrollMore). */}
      <div className={`relative -mx-[14px] flex flex-col ${fill ? "min-h-0 flex-1" : ""}`}>
        <ul
          ref={listRef}
          className={`divide-y divide-brand-100 overflow-y-auto ${hasHeader ? "border-t border-brand-100" : ""} ${fill ? "min-h-0 flex-1" : ""}`}
          style={fill ? undefined : { maxHeight: `calc(${visibleRows * rowRem}rem + ${visibleRows}px)` }}
        >
          {children}
        </ul>
        <ScrollMoreButton visible={canScrollDown} onClick={scrollDown} scrollbarWidth={scrollbarWidth} />
      </div>
    </section>
  );
}

interface ListCardRowProps {
  /** The row's main text (truncated with "…" when too long). */
  label: string;
  /** Optional second line in small grey text (needs ListCard's twoLine). */
  sublabel?: string;
  /** Optional small badges after the label (e.g. <BlockedBadge />). */
  badges?: ReactNode;
  /** Called on a tap on the row. Omitted: a plain, non-interactive row. */
  onClick?: () => void;
  /** Selectable row instead of one that opens something: tinted (accent-50) when true, no chevron. Leave undefined for an opening row. */
  selected?: boolean;
}

/** One row: label (+ sublabel), badges, and a chevron when it opens something. */
export function ListCardRow({ label, sublabel, badges, onClick, selected }: ListCardRowProps) {
  const selectable = selected !== undefined;
  const inner = (
    <>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm text-brand-900">{label}</span>
        {sublabel && <span className="truncate text-xs text-brand-500">{sublabel}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {badges}
        {onClick && !selectable && <ChevronRightIcon className="h-4 w-4 text-brand-500" />}
      </span>
    </>
  );
  const rowClass = `flex w-full items-center justify-between gap-2 px-[14px] text-left ${sublabel ? "h-11" : "h-7"}`;
  if (!onClick) {
    return (
      <li>
        <div className={rowClass}>{inner}</div>
      </li>
    );
  }
  // The tap area is a full-row button UNDER the content (absolute inset-0), not a wrapper around it: the badges may hold their own tap buttons (e.g. the fleet list's status icons with pop-ups), and a button inside a button isn't valid HTML. The content ignores pointer events, except buttons inside it (badges), which stay tappable above the row button.
  return (
    <li className="relative">
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selectable ? selected : undefined}
        aria-label={sublabel ? `${label}, ${sublabel}` : label}
        className={`absolute inset-0 transition ${selected ? "bg-accent-50" : "hover:bg-brand-50"}`}
      />
      <div className={`${rowClass} pointer-events-none relative [&_button]:pointer-events-auto`}>{inner}</div>
    </li>
  );
}

interface ListCardCheckRowProps {
  /** The row's text. */
  label: string;
  /** Whether the checkbox is ticked. */
  checked: boolean;
  /** Called with the new value when the row or its checkbox is tapped. */
  onChange: (checked: boolean) => void;
  /** Locks the checkbox (shown, not changeable), e.g. a user's home department on UserDetailsPage. */
  disabled?: boolean;
  /** Small always-visible tag left of the checkbox, e.g. "Hjem" (says why the row is locked; UI rules: no hover tooltips). */
  badge?: ReactNode;
}

/** A compact row with a checkbox at the right; the whole row is its label, so a tap anywhere toggles it (unless disabled). */
export function ListCardCheckRow({ label, checked, onChange, disabled = false, badge }: ListCardCheckRowProps) {
  return (
    <li>
      <label
        className={`flex h-7 w-full items-center justify-between gap-2 px-[14px] transition ${disabled ? "cursor-default" : "cursor-pointer hover:bg-brand-50"}`}
      >
        {/* Normal weight (user request 2026-12-23): the checklist reads like the form fields around it, not like headings. */}
        <span className="min-w-0 truncate text-sm text-brand-900">{label}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {badge}
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked)}
            className="h-4 w-4 shrink-0 rounded border-brand-300 text-brand-600 focus:ring-accent-500 disabled:opacity-60"
          />
        </span>
      </label>
    </li>
  );
}

/**
 * Two short right-aligned lines for a row's right side (pass as ListCardRow's
 * badges), e.g. a booking's period: "09/07 08:00" over "- 14:00". The line
 * heights match ListCardRow's label (20 px) and sublabel (16 px), so the
 * first line sits on the label's line and the second on the sublabel's,
 * using the space right of the label (user request 2026-12-23).
 */
export function ListCardMeta({ lines }: { lines: [string, string] }) {
  return (
    <span className="flex flex-col items-end text-xs whitespace-nowrap text-brand-700">
      <span className="leading-5">{lines[0]}</span>
      <span className="leading-4">{lines[1]}</span>
    </span>
  );
}

/** A plain text line in the list instead of rows: "Indlæser…", "Ingen … fundet.", or an error (red, UI rules: red only for problems). */
export function ListCardMessage({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <li className={`flex h-7 items-center px-[14px] text-sm ${error ? "text-red-700" : "text-brand-500"}`}>{children}</li>;
}

/** The round 32 px "+" for ListCard's headerAction (e.g. "Opret kunde"); tap-target-44 widens its tap area to 44 px (UI rules). */
export function ListCardAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="tap-target-44 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-white text-brand-700 transition hover:bg-brand-100"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
    </button>
  );
}
