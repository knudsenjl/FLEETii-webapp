import { FleetiiLogoView } from "fleetii-webapp";

// The sizes the app uses: login screen (h-14), page header (h-8), compact
// mobile header (h-6). onClick makes it a "Gå til forsiden" button.
export function Login() {
  return <FleetiiLogoView className="h-14 w-auto" />;
}

export function Header() {
  return <FleetiiLogoView className="h-8 w-auto" onClick={() => {}} />;
}

export function Compact() {
  return <FleetiiLogoView className="h-6 w-auto" />;
}
