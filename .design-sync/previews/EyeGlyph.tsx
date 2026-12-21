import { EyeGlyph } from "fleetii-webapp";

export function Sizes() {
  return (
    <div className="flex items-center gap-4 text-brand-700">
      <EyeGlyph />
      <EyeGlyph className="h-6 w-6" />
      <EyeGlyph className="h-10 w-10" />
    </div>
  );
}

export function ShowPassword() {
  return (
    <div className="relative" style={{ width: 260 }}>
      <input
        type="password"
        defaultValue="hemmeligt"
        className="w-full rounded-lg border border-brand-200 bg-brand-50/60 px-2 py-0.5 text-sm text-brand-800 outline-none"
      />
      <button type="button" aria-label="Vis adgangskode" className="absolute right-2 top-1/2 -translate-y-1/2 text-brand-500">
        <EyeGlyph />
      </button>
    </div>
  );
}
