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

/** Fill colours for ShieldCheckIcon: red-700 (#b91c1c) and brand-500 (#425c79). */
const SHIELD_FILL = { red: "#b91c1c", grey: "#425c79" } as const;

/**
 * Shield with a check mark: startspærre (immobiliser). `fill` colours the
 * inside of the shield (red or grey, see lib/immobilizer.ts's
 * immobilizerIcon for which state gets which) and turns the check mark
 * white so it stays readable; the outline keeps the parent's colour.
 * Without `fill` it is a plain outline icon.
 */
export function ShieldCheckIcon({ fill, ...props }: LineIconProps & { fill?: keyof typeof SHIELD_FILL }) {
  return (
    <LineIcon {...props}>
      <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" fill={fill ? SHIELD_FILL[fill] : "none"} />
      <path d="M9 12l2 2 4-4" stroke={fill ? "#ffffff" : undefined} />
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

/** Gauge: a speedometer dial with a needle — the mileage (Kilometer tile). */
export function GaugeIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M3.5 17a9 9 0 1 1 17 0" />
      <path d="M12 14l4-5" />
      <circle cx="12" cy="14" r="1.5" />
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

/**
 * Battery: the 12 V starter battery. `filled` (battery low) fills the body
 * red (#b91c1c, red-700) and draws the +/- marks white, like ShieldCheckIcon's
 * filled state; the outline keeps the parent's colour.
 */
export function BatteryIcon({ filled = false, ...props }: LineIconProps & { filled?: boolean }) {
  const markStroke = filled ? "#ffffff" : undefined;
  return (
    <LineIcon {...props}>
      <rect x="2" y="7" width="17" height="10" rx="2" fill={filled ? "#b91c1c" : "none"} />
      <path d="M22 11v2" />
      <path d="M6 12h3" stroke={markStroke} />
      <path d="M13 12h3M14.5 10.5v3" stroke={markStroke} />
    </LineIcon>
  );
}

/** Calendar: reservations (AdminFrontpage.tsx's Reservationer card). */
export function CalendarIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18" />
      <path d="M8 3v4M16 3v4" />
    </LineIcon>
  );
}

/** Car seen from the side: vehicles (AdminFrontpage.tsx's Køretøjer card). */
export function CarIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M3 16v-3l2-5h11l3 5h2v3h-2" />
      <path d="M9 16h6" />
      <path d="M3 16h1" />
      <circle cx="6.5" cy="16.5" r="2" />
      <circle cx="17" cy="16.5" r="2" />
      <path d="M6 13h13" />
    </LineIcon>
  );
}

/** Three people: the organisation, its departments and users (AdminFrontpage.tsx's Organisation card). */
export function UsersIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1" />
      <path d="M16 5.2a3 3 0 0 1 0 5.6" />
      <path d="M18 14.2a5 5 0 0 1 3 4.8v1" />
    </LineIcon>
  );
}

/** One person: a single guest or user (DropInGuestPage.tsx's Gæst card). */
export function UserIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" />
    </LineIcon>
  );
}

/** Envelope: an email that will be sent (DropInGuestPage.tsx's info card). */
export function MailIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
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

/** A gear: settings. The header's settings button and the "Indstillinger" buttons (2026-12-27). */
export function GearIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </LineIcon>
  );
}

/** An open book: the Manualer card on Om FLEETii (2026-12-27). */
export function BookIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M12 6.5C10.5 5.3 8.3 4.8 5 5v13c3.3-.2 5.5.3 7 1.5 1.5-1.2 3.7-1.7 7-1.5V5c-3.3-.2-5.5.3-7 1.5z" />
      <path d="M12 6.5v13" />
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

/** Chevron pointing down: marks a dropdown (drawn in place of the browser's own arrow, so it lines up with ChevronRightIcon buttons). */
export function ChevronDownIcon(props: LineIconProps) {
  return (
    <LineIcon {...props}>
      <path d="M6 9l6 6 6-6" />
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
