// A titled content card in the Reservationsdetaljer tile look (§1.3): white,
// 1 px brand-100 border, 12 px radius, 12×14 px padding. Title row: a 16 px
// semibold title on the left; on the right an optional small italic note
// (e.g. "Alle felter skal udfyldes") and an optional 22 px line icon. Used
// for the form cards on DropInGuestPage.tsx and ReservationPage.tsx
// (2026-12-23).
import type { ReactNode } from "react";

interface TileCardProps {
  /** The card's title, e.g. "Gæst". Omitted (with no note/icon): no title row, the content starts at the top (e.g. AboutPage's product card). */
  title?: string;
  /** Small italic grey note right-aligned in the title row. */
  note?: string;
  /** 22 px line icon at the right end of the title row (e.g. <UserIcon />). */
  icon?: ReactNode;
  /** The card's content, stacked with 12 px gaps. */
  children: ReactNode;
}

/** The card: title row, then the content. */
export function TileCard({ title, note, icon, children }: TileCardProps) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-brand-100 px-[14px] py-3">
      {(title || note || icon) && (
        <div className="flex items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold text-brand-900">{title}</h2>}
          {(note || icon) && (
            <span className="flex min-w-0 items-center gap-2">
              {note && <span className="truncate text-right text-xs text-brand-500 italic">{note}</span>}
              {icon && <span className="flex shrink-0 text-brand-500 [&>svg]:h-[22px] [&>svg]:w-[22px]">{icon}</span>}
            </span>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * One form field in a TileCard: a 12 px grey label above the control. Pass
 * the control (input/select) as children and give it STACKED_INPUT_CLASS.
 */
export function StackedField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-brand-500">{label}</span>
      {children}
    </label>
  );
}
