import { InfoCard } from "fleetii-webapp";

export function NoBookings() {
  return (
    <div style={{ width: 340 }}>
      <InfoCard>Du har ingen aktive reservationer.</InfoCard>
    </div>
  );
}

export function Stacked() {
  return (
    <div style={{ width: 340 }} className="flex flex-col gap-3">
      <InfoCard>Du har ingen kommende reservationer.</InfoCard>
      <InfoCard>Tryk på &quot;Ny reservation&quot; for at booke et ledigt køretøj.</InfoCard>
    </div>
  );
}
