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

/** Shared <svg> wrapper for every icon below. */
function LineIcon({ className = "h-[22px] w-[22px]", children }: LineIconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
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
