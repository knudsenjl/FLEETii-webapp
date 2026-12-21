import { useState } from "react";
import { FieldInfoButton, FieldList, FieldRow } from "fleetii-webapp";

function SettingsLabel({ text, info, startOpen = false }: { text: string; info: string; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="relative flex items-center gap-1.5">
      <label className="text-sm font-medium text-brand-700">{text}</label>
      <FieldInfoButton open={open} onToggle={() => setOpen(!open)} message={info} />
    </div>
  );
}

export function Closed() {
  return (
    <div style={{ width: 460 }}>
      <FieldList>
        <FieldRow variant="settings" rawLabel label={<SettingsLabel text="Kræv kilometerstand" info="Brugeren skal indtaste kilometerstand ved afslutning af reservationen." />}>
          <input type="checkbox" defaultChecked className="h-4 w-4 rounded border-brand-300 text-brand-600" />
        </FieldRow>
      </FieldList>
    </div>
  );
}

export function Open() {
  return (
    // No FieldList here: its overflow-hidden would clip the open popup in a
    // one-row list, so the row sits in a plain bordered box instead.
    <div style={{ width: 460, height: 150 }}>
      <div className="rounded-2xl border border-brand-100 bg-white">
        <FieldRow variant="settings" rawLabel label={<SettingsLabel startOpen text="Standard interval" info="Det tidsinterval (i minutter) som start- og sluttidspunkter vælges i." />}>
          <span className="text-sm text-brand-900">15 min</span>
        </FieldRow>
      </div>
    </div>
  );
}
