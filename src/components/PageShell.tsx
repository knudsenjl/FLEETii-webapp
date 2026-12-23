import { createContext, useContext } from "react";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { fadeInUp } from "../lib/motionVariants";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { useIsDesktop } from "../hooks/useMediaQuery";

/** Whether the enclosing PageShell was given minWidth0 — read by PageSection
 * so the two don't need the same boolean passed to both independently (they
 * were always passed together at every call site anyway). */
const MinWidth0Context = createContext(false);
export function usePageShellMinWidth0() {
  return useContext(MinWidth0Context);
}

/** Whether the enclosing PageShell is showing its phone layout right now
 * (the user hasn't switched to wide format): read by
 * PageSection and PageHeader so they keep their phone look (padding, title
 * size) on wide screens too, without each page passing it again. */
const NarrowContext = createContext(false);
export function usePageShellNarrow() {
  return useContext(NarrowContext);
}

/** Whether the enclosing PageShell offers the wide-format switch
 * (`allowWide`): PageHeader then shows its wide/narrow button (top icon row), on 768 px+
 * screens only (see useWideLayout.ts). */
const WideToggleContext = createContext(false);
export function usePageShellWideToggle() {
  return useContext(WideToggleContext);
}

/**
 * The reference phone every phone-layout screen is designed to fit without
 * page scrolling (user decision 2026-12-23; rule in CLAUDE.md's UI rules):
 * a regular iPhone 16 running FLEETii as a home-screen app (PWA, standalone),
 * 393 px wide and about 790 px tall below the status bar. The iPhone 17 is a
 * little bigger (402 × ~812), so a screen that fits here fits both. On a
 * 768 px+ screen the phone layout is drawn in a frame of exactly this size,
 * so what you see on a PC is what the phone shows.
 */
const PHONE_FRAME_CLASS = "h-[790px] max-h-svh w-[393px] rounded-[40px] border border-brand-200 shadow-2xl shadow-brand-900/15 [transform:translateZ(0)]";

/**
 * The frame's element id. Modal.tsx portals its dialogs into it, so a
 * dialog drawn outside the page's own JSX (e.g. BookingDetailsPage's
 * ConfirmDialog) still lands in the frame. The frame's transform makes it
 * the containing block for position: fixed, so every "full-screen" overlay
 * inside it (Modal, ClickOutsideOverlay, the QR scanner) covers just the
 * frame, as it would cover the phone's screen (user request 2026-12-23).
 * Pop-ups portalled to document.body (TableIconPopupButton,
 * VehicleHealthIndicator) are outside the frame and keep using window
 * coordinates, so they are unaffected.
 */
export const PHONE_FRAME_ID = "fleetii-phone-frame";

interface PageShellProps {
  children: ReactNode;
  /** Adds min-w-0 throughout (here and in any nested PageSection) — needed
   * by pages whose content (e.g. a wide scrollable table) would otherwise
   * force the flex column wider than the viewport instead of scrolling
   * internally. */
  minWidth0?: boolean;
  /** Whether the header's wide-format button may widen this page (default
   * true). False for pages that were phone-width even before the
   * mobile-first change (BookingsPage, BookingPage's empty state). */
  allowWide?: boolean;
}

/** The outer chrome shared by every top-level page: full-height brand
 * background, a decorative radial-gradient glow in the top-left corner, and
 * a centered column that fades/slides in on mount. Only owns the shell —
 * each page still renders its own PageHeader/section/etc as children.
 * Previously hand-copied verbatim across ~25 page files.
 *
 * Every page is mobile-first, as on an iPhone, on every screen size
 * (2026-12-21): a phone-width column (max 448 px, centered; since
 * 2026-12-23 drawn inside a phone-sized frame on 768 px+ screens, see
 * PHONE_FRAME_CLASS), with the page
 * padding, PageSection's padding and PageHeader's title size kept at their
 * phone values on wide screens too (via usePageShellNarrow). On a 768 px+
 * screen the header's button switches to wide format (useWideLayout.ts):
 * the wider paddings the pages had before, across the whole window width
 * (since 2026-12-23; it was a max-w-7xl column), unless allowWide is false. */
export function PageShell({ children, minWidth0 = false, allowWide = true }: PageShellProps) {
  const minW0 = minWidth0 ? "min-w-0 " : "";
  const wideToggle = allowWide;
  /** Wide format chosen (and the screen is wide enough): show the page as before the mobile-first change. */
  const wideActive = useWideLayoutActive();
  const narrow = !(wideToggle && wideActive);
  /** Phone layout on a 768 px+ screen: draw the page in the reference phone's frame, centred on the window. */
  const isDesktop = useIsDesktop();
  const phoneFrame = narrow && isDesktop;
  const page = (
    <div
      id={phoneFrame ? PHONE_FRAME_ID : undefined}
      className={`relative flex flex-col overflow-hidden bg-brand-50 px-4 py-6 text-brand-900 ${
        phoneFrame ? PHONE_FRAME_CLASS : "h-svh"
      } ${narrow ? "" : "sm:px-6 lg:px-8"}`}
    >
      <div
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_0%,theme(colors.brand.100),transparent_45%)]"
        aria-hidden="true"
      />
      {/* Wide format uses the whole window width (user request 2026-12-23: administrators on PCs want big maps); the phone layout stays a phone-width column. */}
      <div className={`mx-auto flex ${minW0}min-h-0 w-full ${narrow ? "max-w-md" : ""} flex-1 flex-col gap-6`}>
        <motion.main {...fadeInUp} className={`flex ${minW0}min-h-0 flex-1 flex-col`}>
          {children}
        </motion.main>
      </div>
    </div>
  );
  return (
    <MinWidth0Context.Provider value={minWidth0}>
      <NarrowContext.Provider value={narrow}>
        <WideToggleContext.Provider value={wideToggle}>
          {phoneFrame ? <div className="flex h-svh items-center justify-center bg-brand-100">{page}</div> : page}
        </WideToggleContext.Provider>
      </NarrowContext.Provider>
    </MinWidth0Context.Provider>
  );
}
