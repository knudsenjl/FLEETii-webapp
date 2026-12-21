import { Button, HornIcon } from "fleetii-webapp";

export function Sizes() {
  return (
    <div className="flex items-center gap-4 text-brand-700">
      <HornIcon />
      <HornIcon className="h-8 w-8" />
    </div>
  );
}

export function InHornButton() {
  return (
    <div style={{ width: 160 }}>
      <Button type="button" className="flex w-full items-center justify-center gap-2">
        <HornIcon />
        Horn
      </Button>
    </div>
  );
}
