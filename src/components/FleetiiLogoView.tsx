// The FLEETii wordmark image, props-only: no router or auth. FleetiiLogo.tsx
// wraps it with the app's "click to go to your home page" wiring; this file
// exists separately so the design system library (.design-sync/entry.ts) can
// ship the logo without pulling in AuthContext/Supabase.
import logo from "../assets/fleetii-logo.png";

export interface FleetiiLogoViewProps {
  /** Classes for the <img>, mainly its height (e.g. "h-8 w-auto"). */
  className?: string;
  /** When given, the logo is wrapped in a button that calls this (PageHeader uses it to go to the user's home page). Omit for a plain image. */
  onClick?: () => void;
}

/** Renders the FLEETii logo image, wrapped in a "Gå til forsiden" button when onClick is set. */
export function FleetiiLogoView({ className = "h-10 w-auto", onClick }: FleetiiLogoViewProps) {
  const img = <img src={logo} alt="FLEETii" className={className} draggable={false} />;

  if (!onClick) return img;

  return (
    <button type="button" onClick={onClick} aria-label="Gå til forsiden">
      {img}
    </button>
  );
}
