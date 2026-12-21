import { VehicleHealthIndicator } from "fleetii-webapp";

export function Warning() {
  return (
    <div className="flex items-center gap-2 text-sm text-brand-900">
      CX 12 345
      <VehicleHealthIndicator
        issues={[{ label: "Kilometerstand", severity: "warning", detail: " ikke opdateret siden 12.12.2026 14:03" }]}
      />
    </div>
  );
}

export function ErrorState() {
  return (
    <div className="flex items-center gap-2 text-sm text-brand-900">
      DK 48 211
      <VehicleHealthIndicator
        issues={[
          { label: "GPS-position", severity: "error", detail: " ikke modtaget i 3 dage" },
          { label: "Drivmiddelniveau", severity: "warning", detail: " ikke opdateret siden 15.12.2026" },
        ]}
      />
    </div>
  );
}

export function Offline() {
  return (
    <div className="flex items-center gap-2 text-sm text-brand-900">
      AB 98 765
      <VehicleHealthIndicator issues={[{ label: "Online", severity: "error", detail: " offline siden 17.12.2026 22:40", offline: true }]} />
    </div>
  );
}
