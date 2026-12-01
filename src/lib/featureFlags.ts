// Compile-time switches for UI features that exist in code but aren't ready
// to show to users yet. Flip a flag to true to bring the feature back.

/**
 * Whether the "Blink" (2hire "locate") and "Horn" vehicle buttons are shown.
 * Off since 2026-12-01: Horn is still a stub and Blink isn't reliably
 * functional yet. Gates the buttons in VehicleLockControlsRow.tsx
 * (BookingDetailsPage/VehicleDetailsPage) and BookingPage.tsx's hero card;
 * the underlying hooks/handlers are left in place.
 */
export const SHOW_BLINK_HORN = false;
