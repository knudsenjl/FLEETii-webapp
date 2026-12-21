import { FieldRow, SettingsSectionHeading } from "fleetii-webapp";

export function TableHeader() {
  return (
    <div style={{ width: 460 }} className="overflow-hidden rounded-2xl border border-brand-100 bg-white">
      <SettingsSectionHeading>Tilladelser</SettingsSectionHeading>
      <div className="divide-y divide-brand-100">
        <FieldRow variant="settings" label="Må oprette reservationer">
          <input type="checkbox" defaultChecked className="h-4 w-4 rounded border-brand-300 text-brand-600" />
        </FieldRow>
        <FieldRow variant="settings" label="Må se alle reservationer">
          <input type="checkbox" className="h-4 w-4 rounded border-brand-300 text-brand-600" />
        </FieldRow>
      </div>
    </div>
  );
}
