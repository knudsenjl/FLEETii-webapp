import { FieldList, FieldRow, BlockedBadge } from "fleetii-webapp";

export function DetailRows() {
  return (
    <div style={{ width: 420 }}>
      <FieldList>
        <FieldRow label="Nummerplade">
          <span className="text-sm text-brand-900">CX 12 345</span>
        </FieldRow>
        <FieldRow label="Mærke og model">
          <span className="text-sm text-brand-900">Volkswagen ID.4 Pro</span>
        </FieldRow>
        <FieldRow label="Drivmiddel">
          <span className="text-sm text-brand-900">El</span>
        </FieldRow>
        <FieldRow label="Kilometerstand">
          <span className="text-sm text-brand-900">24.318 km</span>
        </FieldRow>
        <FieldRow label="Status">
          <span>
            <BlockedBadge />
          </span>
        </FieldRow>
      </FieldList>
    </div>
  );
}

export function SettingsRows() {
  return (
    <div style={{ width: 520 }}>
      <FieldList>
        <FieldRow variant="settings" label="Standard interval (minutter)">
          <input
            type="number"
            defaultValue={15}
            style={{ width: 80 }} className="rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-0.5 text-sm text-brand-800 outline-none"
          />
        </FieldRow>
        <FieldRow variant="settings" label="Kræv anvendelse ved reservation">
          <input type="checkbox" defaultChecked className="h-4 w-4 rounded border-brand-300 text-brand-600" />
        </FieldRow>
      </FieldList>
    </div>
  );
}

export function FormRow() {
  return (
    <div style={{ width: 420 }}>
      <FieldRow label="Afdeling">
        <select className="rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-0.5 text-sm text-brand-800 outline-none">
          <option>Hovedkontor Aarhus</option>
          <option>Lager Vejle</option>
        </select>
      </FieldRow>
    </div>
  );
}
