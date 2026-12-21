import { CountBadge, DashboardTile } from "fleetii-webapp";

const noop = () => {};

export function AdminDashboard() {
  return (
    <div className="flex flex-wrap gap-3">
      <DashboardTile label="AFDELINGER" onClick={noop} />
      <DashboardTile label="KØRETØJER" onClick={noop} />
      <DashboardTile label="BRUGERE" onClick={noop}>
        <CountBadge count={2} />
      </DashboardTile>
      <DashboardTile label="RAPPORTER" onClick={noop} dimmed />
    </div>
  );
}

export function Disabled() {
  return <DashboardTile label="BESTILLINGER" onClick={noop} disabled />;
}
