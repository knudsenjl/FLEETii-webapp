import { LeafletMap } from "fleetii-webapp";

// Map tiles come from tile.openstreetmap.org at runtime; where that host is
// unreachable the map shows its grey background with markers and controls.
export function SingleVehicle() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-brand-100" style={{ width: 520, height: 300 }}>
      <LeafletMap
        lat={56.1572}
        lng={10.2107}
        zoom={14}
        markerLat={56.1572}
        markerLng={10.2107}
        markerTooltip="CX 12 345 · VW ID.4"
        className="absolute inset-0"
      />
    </div>
  );
}

export function Fleet() {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-brand-100" style={{ width: 520, height: 300 }}>
      <LeafletMap
        lat={56.155}
        lng={10.205}
        zoom={12}
        showMarker={false}
        permanentTooltips
        extraMarkers={[
          { id: "a", lat: 56.1572, lng: 10.2107, tooltip: "CX 12 345" },
          { id: "b", lat: 56.1496, lng: 10.1866, tooltip: "DK 48 211", active: true },
          { id: "c", lat: 56.1702, lng: 10.1899, tooltip: "AB 98 765" },
        ]}
        className="absolute inset-0"
      />
    </div>
  );
}
