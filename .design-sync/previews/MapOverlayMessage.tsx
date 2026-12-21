import { MapOverlayMessage } from "fleetii-webapp";

// Normally laid over a LeafletMap; a plain tinted panel stands in for the map
// tiles here (they come from the network).
export function NoGpsPosition() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-brand-100 bg-brand-100" style={{ width: 420, height: 240 }}>
      <MapOverlayMessage>Køretøjet har ingen GPS-position endnu</MapOverlayMessage>
    </div>
  );
}
