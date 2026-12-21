import { PageLoading } from "fleetii-webapp";

// Fills the viewport (h-svh) like it does on a detail page while its record loads.
export function LoadingVehicle() {
  return <PageLoading label="Indlæser køretøj…" />;
}
