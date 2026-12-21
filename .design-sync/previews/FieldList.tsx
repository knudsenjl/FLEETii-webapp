import { FieldList, FieldRow } from "fleetii-webapp";

export function BookingDetails() {
  return (
    <div style={{ width: 420 }}>
      <FieldList>
        <FieldRow label="Bruger">
          <span className="text-sm text-brand-900">Mette Hansen</span>
        </FieldRow>
        <FieldRow label="Start">
          <span className="text-sm text-brand-900">19.12.2026 08:00</span>
        </FieldRow>
        <FieldRow label="Slut">
          <span className="text-sm text-brand-900">19.12.2026 16:00</span>
        </FieldRow>
        <FieldRow label="Anvendelse">
          <span className="text-sm text-brand-900">Kundebesøg</span>
        </FieldRow>
      </FieldList>
    </div>
  );
}
