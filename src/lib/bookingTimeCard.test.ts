import { describe, expect, it } from "vitest";
import { bookingPhase, bookingTimeCardModel } from "./bookingTimeCard";

// Saturday 19 Dec 2026; Danish time is UTC+1 in winter.
const start = "2026-12-19T08:00:00Z"; // 09:00
const end = "2026-12-19T12:00:00Z"; // 13:00

describe("bookingPhase", () => {
  it("is before, active and ended at the right moments", () => {
    expect(bookingPhase(start, end, "2026-12-19T07:59:00Z")).toBe("before");
    expect(bookingPhase(start, end, start)).toBe("active");
    expect(bookingPhase(start, end, end)).toBe("ended");
    expect(bookingPhase(start, null, "2030-01-01T00:00:00Z")).toBe("active");
  });
});

describe("bookingTimeCardModel", () => {
  it("before start today: I dag, empty bar, Starter om", () => {
    expect(bookingTimeCardModel(start, end, "2026-12-19T06:00:00Z")).toEqual({
      phase: "before",
      dayLabel: "I dag",
      dayTone: "today",
      startTime: "09:00",
      endTime: "13:00",
      startCaption: "Start",
      endCaption: "Slut",
      progress: 0,
      caption: "Starter om 2 t",
    });
  });

  it("tomorrow and later days", () => {
    expect(bookingTimeCardModel(start, end, "2026-12-18T10:00:00Z").dayLabel).toBe("I morgen");
    const later = bookingTimeCardModel(start, end, "2026-12-16T10:00:00Z");
    expect(later.dayLabel).toBe("lør. 19. dec.");
    expect(later.dayTone).toBe("other");
  });

  it("while active: progress and time left", () => {
    const model = bookingTimeCardModel(start, end, "2026-12-19T09:00:00Z");
    expect(model.phase).toBe("active");
    expect(model.progress).toBeCloseTo(0.25);
    expect(model.caption).toBe("3 t tilbage");
  });

  it("after end: Afsluttet, full bar", () => {
    const model = bookingTimeCardModel(start, end, "2026-12-19T15:00:00Z");
    expect(model).toMatchObject({ phase: "ended", dayLabel: "Afsluttet", dayTone: "ended", progress: 1, caption: "Afsluttet kl. 13:00" });
  });

  it("multi-day: N dage, dates under the times", () => {
    const model = bookingTimeCardModel(start, "2026-12-21T12:00:00Z", "2026-12-19T09:00:00Z");
    expect(model).toMatchObject({ dayLabel: "3 dage", startCaption: "lør. 19. dec.", endCaption: "man. 21. dec." });
  });

  it("open-ended: no end time", () => {
    expect(bookingTimeCardModel(start, null, "2026-12-19T09:00:00Z")).toMatchObject({ endTime: "—", progress: 0, caption: "Ingen sluttid" });
  });
});
