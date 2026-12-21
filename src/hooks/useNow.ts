// A ticking "now" for screens whose text depends on the current time
// (e.g. BookingDetailsPage's "Starter om …" / "3 t 20 min tilbage" and its
// before/active/ended state), so they move on without a reload.
import { useEffect, useState } from "react";
import { nowUtcIso } from "../lib/time";

/** The current time as a UTC ISO string, refreshed every intervalMs (default 30 s) while the component is mounted. */
export function useNow(intervalMs = 30_000): string {
  const [now, setNow] = useState(nowUtcIso);
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowUtcIso()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
