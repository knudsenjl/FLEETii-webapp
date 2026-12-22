// A thin amber band at the very top of every page on staging (dev.fleetii.dk,
// its deploy previews and localhost), so staging is never mistaken for
// production — staging will hold a copy of production's customers (staging
// rework, 2026-12-22). Renders nothing in production. Amber, not red: it is a
// reminder, not a problem (UI rules).
import { isStagingSite } from "../lib/environment";

/** The band; decided once at load, since the database a build talks to never changes while it runs. */
export function StagingBand() {
  if (!isStagingSite()) return null;
  return (
    <div className="bg-amber-300 py-0.5 text-center text-[11px] font-semibold tracking-[0.08em] text-amber-950 uppercase">
      Staging · testmiljø
    </div>
  );
}
