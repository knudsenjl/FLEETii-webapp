// The time card on BookingDetailsPage (doc/reservationsdetaljer.md §1.2):
// the booking's purpose and day pill on top; start time, progress bar and
// end time below. Props-only — the content comes from
// lib/bookingTimeCard.ts's bookingTimeCardModel.
import type { BookingTimeCardModel } from "../lib/bookingTimeCard";
import { BriefcaseIcon } from "./LineIcons";

interface BookingTimeCardProps {
  /** The booking's purpose (Anvendelse). */
  purpose: string;
  /** What to show; see bookingTimeCardModel. */
  model: BookingTimeCardModel;
}

const PILL_CLASS = {
  today: "bg-accent-100 text-accent-800",
  other: "bg-brand-100 text-brand-700",
  ended: "bg-brand-100 text-brand-500",
} as const;

/** One time with its caption under it ("Start"/"Slut" or a date). */
function TimeColumn({ time, caption, align }: { time: string; caption: string; align: "left" | "right" }) {
  return (
    <div className={`flex shrink-0 flex-col ${align === "right" ? "items-end" : "items-start"}`}>
      <span className="text-base leading-tight font-semibold text-brand-900">{time}</span>
      <span className="text-xs text-brand-500">{caption}</span>
    </div>
  );
}

/** The grey card with purpose, day pill, times and progress. */
export function BookingTimeCard({ purpose, model }: BookingTimeCardProps) {
  const ended = model.phase === "ended";
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-brand-50 px-[14px] py-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-brand-900">
          <BriefcaseIcon className="h-[18px] w-[18px] shrink-0 text-brand-500" />
          <span className="truncate">{purpose}</span>
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL_CLASS[model.dayTone]}`}>{model.dayLabel}</span>
      </div>
      <div className="flex items-center gap-3">
        <TimeColumn time={model.startTime} caption={model.startCaption} align="left" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div
            className="h-1.5 overflow-hidden rounded-full bg-brand-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(model.progress * 100)}
            aria-label="Forløbet tid"
          >
            <div className={`h-full rounded-full ${ended ? "bg-brand-300" : "bg-accent-600"}`} style={{ width: `${model.progress * 100}%` }} />
          </div>
          <span className="text-center text-xs text-brand-500">{model.caption}</span>
        </div>
        <TimeColumn time={model.endTime} caption={model.endCaption} align="right" />
      </div>
    </div>
  );
}
