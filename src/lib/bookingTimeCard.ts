// Works out what BookingDetailsPage's time card shows
// (doc/reservationsdetaljer.md §1.2): the booking's phase (before / active /
// ended), the day pill, the start/end times with their captions, the
// progress bar and its caption. Pure, so it can be tested and the card
// itself (BookingTimeCard.tsx) stays props-only.
import {
  danishDaysBetween,
  formatDanishClock,
  formatDanishDuration,
  formatDanishShortDay,
  toUtcMs,
  utcToDanishParts,
} from "./time";

/** Where the booking is in time: not started yet, running, or over. */
export type BookingPhase = "before" | "active" | "ended";

/** Everything the time card shows. */
export type BookingTimeCardModel = {
  phase: BookingPhase;
  /** "I dag", "I morgen", "fre. 19. dec.", "3 dage" or "Afsluttet". */
  dayLabel: string;
  /** Pill colours: "today" accent, "other" grey-blue, "ended" grey. */
  dayTone: "today" | "other" | "ended";
  /** Start time "HH:MM" (Danish). */
  startTime: string;
  /** End time "HH:MM" (Danish), or "—" for an open-ended booking. */
  endTime: string;
  /** Under the start time: "Start", or the start date when the booking spans several days. */
  startCaption: string;
  /** Under the end time: "Slut", or the end date when the booking spans several days. */
  endCaption: string;
  /** How much of the booking has passed, 0–1. */
  progress: number;
  /** Under the bar: "Starter om 2 t", "3 t 20 min tilbage", "Afsluttet kl. 14:05" or "Ingen sluttid". */
  caption: string;
};

/** The phase of a booking at nowIso. An open-ended booking (endIso null) never ends. */
export function bookingPhase(startIso: string, endIso: string | null, nowIso: string): BookingPhase {
  const now = toUtcMs(nowIso);
  if (now < toUtcMs(startIso)) return "before";
  if (endIso !== null && now >= toUtcMs(endIso)) return "ended";
  return "active";
}

/** Builds the time card's content for a booking at nowIso. */
export function bookingTimeCardModel(startIso: string, endIso: string | null, nowIso: string): BookingTimeCardModel {
  const phase = bookingPhase(startIso, endIso, nowIso);
  const now = toUtcMs(nowIso);
  const start = toUtcMs(startIso);
  const end = endIso !== null ? toUtcMs(endIso) : null;
  const spanDays = endIso !== null ? danishDaysBetween(startIso, endIso) + 1 : 1;
  const multiDay = spanDays > 1;

  let dayLabel: string;
  let dayTone: BookingTimeCardModel["dayTone"] = "other";
  if (phase === "ended") {
    dayLabel = "Afsluttet";
    dayTone = "ended";
  } else if (multiDay) {
    dayLabel = `${spanDays} dage`;
  } else {
    const daysAway = danishDaysBetween(nowIso, startIso);
    if (daysAway <= 0) {
      dayLabel = "I dag";
      dayTone = "today";
    } else if (daysAway === 1) {
      dayLabel = "I morgen";
    } else {
      dayLabel = formatDanishShortDay(startIso);
    }
  }

  let progress = 0;
  let caption: string;
  if (phase === "before") {
    caption = `Starter om ${formatDanishDuration(start - now)}`;
  } else if (phase === "ended") {
    progress = 1;
    caption = `Afsluttet ${formatDanishClock(endIso as string, nowIso)}`;
  } else if (end === null) {
    caption = "Ingen sluttid";
  } else {
    progress = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
    caption = `${formatDanishDuration(end - now)} tilbage`;
  }

  return {
    phase,
    dayLabel,
    dayTone,
    startTime: utcToDanishParts(startIso).time,
    endTime: endIso !== null ? utcToDanishParts(endIso).time : "—",
    startCaption: multiDay ? formatDanishShortDay(startIso) : "Start",
    endCaption: multiDay && endIso !== null ? formatDanishShortDay(endIso) : "Slut",
    progress,
    caption,
  };
}
