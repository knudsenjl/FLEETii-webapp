import { CountBadge, DashboardTile } from "fleetii-webapp";

const noop = () => {};

// CountBadge is absolutely positioned (bottom-right) and always sits inside a
// DashboardTile, the only place the app renders it.
export function OnDashboardTile() {
  return (
    <DashboardTile label="BESTILLINGER" onClick={noop}>
      <CountBadge count={3} />
    </DashboardTile>
  );
}

export function LargeCount() {
  return (
    <DashboardTile label="KØRETØJER" onClick={noop}>
      <CountBadge count={128} />
    </DashboardTile>
  );
}
