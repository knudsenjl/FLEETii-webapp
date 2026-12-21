import { RequiredMark } from "fleetii-webapp";

export function NextToLabel() {
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center text-sm font-medium text-brand-700">
        Nummerplade <RequiredMark />
      </label>
      <p className="text-xs text-brand-500">
        <RequiredMark /> Feltet skal udfyldes
      </p>
    </div>
  );
}
