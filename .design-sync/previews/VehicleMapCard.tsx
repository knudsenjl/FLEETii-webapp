import { VehicleMapCard } from "fleetii-webapp";

// Map tiles come from tile.openstreetmap.org at runtime (see LeafletMap).
export function WithAddress() {
  return (
    <div className="flex flex-col" style={{ width: 460, height: 300 }}>
      <VehicleMapCard
        lat={56.1572}
        lng={10.2107}
        zoom={15}
        markerLat={56.1572}
        markerLng={10.2107}
        hasPosition
        markerTooltip="CX 12 345"
        addressLoading={false}
        liveEnabled={false}
        address="Banegårdspladsen 1, 8000 Aarhus C"
      />
    </div>
  );
}

export function NoGpsPosition() {
  return (
    <div className="flex flex-col" style={{ width: 460, height: 260 }}>
      <VehicleMapCard
        lat={56.1572}
        lng={10.2107}
        zoom={12}
        markerLat={56.1572}
        markerLng={10.2107}
        hasPosition={false}
        markerTooltip="CX 12 345"
        addressLoading={false}
        liveEnabled={false}
        address={null}
      />
    </div>
  );
}
