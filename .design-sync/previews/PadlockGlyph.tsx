import { PadlockGlyph } from "fleetii-webapp";

export function LockedAndUnlocked() {
  return (
    <div className="flex items-center gap-6">
      <span className="text-red-600">
        <PadlockGlyph locked className="h-8 w-8" title="Låst" />
      </span>
      <span className="text-green-600">
        <PadlockGlyph locked={false} className="h-8 w-8" title="Låst op" />
      </span>
    </div>
  );
}

export function Inline() {
  return (
    <div className="flex items-center gap-1.5 text-sm text-brand-800">
      <span className="text-red-600">
        <PadlockGlyph locked />
      </span>
      Låst
    </div>
  );
}
