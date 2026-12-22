// Simple stroke ("line") icons for the booking-details redesign
// (doc/reservationsdetaljer.md): 24×24 viewBox, 2 px stroke in
// currentColor, so the parent's text colour colours them. Size them with
// className (default h-[22px] w-[22px], the spec's icon size). Always
// decorative (aria-hidden): the button or text next to them carries the
// meaning.
import type { ReactNode } from "react";

interface LineIconProps {
  className?: string;
}

/** Shared <svg> wrapper for every icon below. strokeWidth defaults to the spec's 2 px; an icon may draw heavier to look balanced next to its pair (NarrowIcon). */
function LineIcon({ className = "h-[22px] w-[22px]", strokeWidth = 2, children }: LineIconProps & { strokeWidth?: number; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

/** Wi-fi waves: the vehicle is online. */
export function WifiIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M2 8.8a15 15 0 0 1 20 0" />
      <path d="M5 12.6a10 10 0 0 1 14 0" />
      <path d="M8.5 16.3a5 5 0 0 1 7 0" />
      <path d="M12 20h.01" />
    </LineIcon>
  );
}

/** Wi-fi waves with a diagonal line through them: the vehicle is offline. */
export function WifiOffIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M2 8.8a15 15 0 0 1 20 0" />
      <path d="M5 12.6a10 10 0 0 1 14 0" />
      <path d="M8.5 16.3a5 5 0 0 1 7 0" />
      <path d="M12 20h.01" />
      <path d="M3 3l18 18" />
    </LineIcon>
  );
}

/** Shield with a check mark: startspærre (immobiliser). */
export function ShieldCheckIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </LineIcon>
  );
}

/** Briefcase: the booking's purpose (Anvendelse). */
export function BriefcaseIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      <path d="M3 13h18" />
    </LineIcon>
  );
}

/** Fuel pump: Drivmiddel and its level. */
export function FuelIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16" />
      <path d="M3 21h12" />
      <path d="M4 10h10" />
      <path d="M14 8h2a2 2 0 0 1 2 2v6a1.5 1.5 0 0 0 3 0V8l-3-3" />
    </LineIcon>
  );
}

/** Route: two points joined by a winding road — the remaining range (Rækkevidde). */
export function RouteIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <circle cx="6" cy="19" r="3" />
      <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
      <circle cx="18" cy="5" r="3" />
    </LineIcon>
  );
}

/** Battery: the 12 V starter battery. */
export function BatteryIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <rect x="2" y="7" width="17" height="10" rx="2" />
      <path d="M22 11v2" />
      <path d="M6 12h3" />
      <path d="M13 12h3M14.5 10.5v3" />
    </LineIcon>
  );
}

/** Clock: the map placeholder before start and after end. */
export function ClockIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </LineIcon>
  );
}

/** Chevron pointing right: a row that opens another page. */
export function ChevronRightIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M9 6l6 6-6 6" />
    </LineIcon>
  );
}

/** Four arrows pointing out to the corners (the usual "full screen" icon): switch a mobile-first page to wide format. */
export function WidenIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M9 3H3v6M3 3l7 7" />
      <path d="M15 3h6v6M21 3l-7 7" />
      <path d="M3 15v6h6M3 21l7-7" />
      <path d="M21 15v6h-6M21 21l-7-7" />
    </LineIcon>
  );
}

/** Four arrows pointing in from the corners (the usual "exit full screen" icon): switch a page back to the phone layout. Drawn to the same outer edges (3–21) and arrowhead size (6) as WidenIcon, with a slightly heavier line (2.5), so the two look the same size: arrowheads in the middle otherwise read as smaller. */
export function NarrowIcon(props: LineIconProps) {
  return (
    <LineIcon {...props} strokeWidth={2.5}>
      <path d="M3 3l7 7M10 4v6H4" />
      <path d="M21 3l-7 7M14 4v6h6" />
      <path d="M3 21l7-7M4 14h6v6" />
      <path d="M21 21l-7-7M20 14h-6v6" />
    </LineIcon>
  );
}
