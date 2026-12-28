// Tests for reservationFlow.ts: a flow is "done" only after it was marked,
// ids are read safely from any router state, and the list stays capped
// (code review L8).
import { beforeEach, describe, expect, it } from "vitest";
import { isReservationFlowDone, markReservationFlowDone, newReservationFlowId, reservationFlowIdOf } from "./reservationFlow";

/** A tiny in-memory sessionStorage for the node test environment. */
function installSessionStorage(): void {
  const store = new Map<string, string>();
  (globalThis as { sessionStorage?: Pick<Storage, "getItem" | "setItem"> }).sessionStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
  };
}

beforeEach(installSessionStorage);

describe("reservationFlow", () => {
  it("marks a flow done, and only that one", () => {
    const a = newReservationFlowId();
    const b = newReservationFlowId();
    expect(a).not.toBe(b);
    markReservationFlowDone(a);
    expect(isReservationFlowDone(a)).toBe(true);
    expect(isReservationFlowDone(b)).toBe(false);
    expect(isReservationFlowDone(null)).toBe(false);
  });

  it("reads the id from router state, ignoring anything malformed", () => {
    expect(reservationFlowIdOf({ reservationFlowId: "x" })).toBe("x");
    expect(reservationFlowIdOf({ reservationFlowId: 5 })).toBeNull();
    expect(reservationFlowIdOf(null)).toBeNull();
    expect(reservationFlowIdOf("nope")).toBeNull();
  });

  it("keeps only the newest 50 ids", () => {
    const ids = Array.from({ length: 51 }, (_, i) => `flow-${i}`);
    ids.forEach(markReservationFlowDone);
    expect(isReservationFlowDone("flow-0")).toBe(false);
    expect(isReservationFlowDone("flow-50")).toBe(true);
  });
});
