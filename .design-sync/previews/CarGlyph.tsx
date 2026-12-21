import { CarGlyph } from "fleetii-webapp";

export function Sizes() {
  return (
    <div className="flex items-end gap-4 text-brand-700">
      <CarGlyph />
      <CarGlyph className="h-10 w-16" />
      <CarGlyph className="h-16 w-24" title="Køretøj" />
    </div>
  );
}

export function Driving() {
  return (
    <div className="flex items-center gap-2 text-sm text-brand-900">
      <span className="text-green-600">
        <CarGlyph title="Kører" />
      </span>
      I brug · CX 12 345
    </div>
  );
}
