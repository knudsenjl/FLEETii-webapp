import { Button, InlinePopup } from "fleetii-webapp";

// InlinePopup hugs its nearest `relative` ancestor; the anchors below play
// the part of the button it explains.
export function InfoBelow() {
  return (
    <div style={{ height: 120, width: 300 }}>
      <div className="relative w-fit">
        <Button type="button">Rapporter</Button>
        <InlinePopup visible message="Rapporter er ikke tilgængelige endnu." />
      </div>
    </div>
  );
}

export function WarningAbove() {
  return (
    <div style={{ height: 140, width: 300, paddingTop: 80 }}>
      <div className="relative w-fit">
        <Button type="button" variant="danger">Slet bruger</Button>
        <InlinePopup
          visible
          position="top"
          variant="warning"
          message="Du kan ikke slette den sidste administrator i afdelingen."
        />
      </div>
    </div>
  );
}

export function AlignedRight() {
  return (
    <div style={{ height: 120, width: 300 }} className="flex items-start justify-end">
      <div className="relative w-fit">
        <Button type="button">Lås op</Button>
        <InlinePopup visible align="right" message="Køretøjet kan først låses op 15 minutter før reservationens start." />
      </div>
    </div>
  );
}
