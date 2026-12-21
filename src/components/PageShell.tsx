import { createContext, useContext } from "react";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { fadeInUp } from "../lib/motionVariants";
import { useWideLayoutActive } from "../hooks/useWideLayout";

/** Whether the enclosing PageShell was given minWidth0 — read by PageSection
 * so the two don't need the same boolean passed to both independently (they
 * were always passed together at every call site anyway). */
const MinWidth0Context = createContext(false);
export function usePageShellMinWidth0() {
  return useContext(MinWidth0Context);
}

/** Whether the enclosing PageShell is showing its phone layout right now
 * (`narrow`, and the user hasn't switched to wide format): read by
 * PageSection and PageHeader so they keep their phone look (padding, title
 * size) on wide screens too, without each page passing it again. */
const NarrowContext = createContext(false);
export function usePageShellNarrow() {
  return useContext(NarrowContext);
}

/** Whether the enclosing PageShell offers the wide-format switch (`narrow`
 * and `allowWide`): PageHeader then shows its wide/narrow button, on 768 px+
 * screens only (see useWideLayout.ts). */
const WideToggleContext = createContext(false);
export function usePageShellWideToggle() {
  return useContext(WideToggleContext);
}

interface PageShellProps {
  children: ReactNode;
  /** Adds min-w-0 throughout (here and in any nested PageSection) — needed
   * by pages whose content (e.g. a wide scrollable table) would otherwise
   * force the flex column wider than the viewport instead of scrolling
   * internally. */
  minWidth0?: boolean;
  /** Phone-width column (max 448 px, centered) on every screen size, for
   * pages that are always shown mobile-first, as on an iPhone (search for
   * "PageShell narrow" / "minWidth0 narrow" to list them). Also keeps the page
   * padding, PageSection's padding and PageHeader's title size at their
   * phone values on wide screens (via usePageShellNarrow). On a 768 px+
   * screen the user can switch such a page back to the wide layout with the
   * header's button (useWideLayout.ts), unless allowWide is false. */
  narrow?: boolean;
  /** With `narrow`: whether the header's wide-format button may widen this
   * page (default true). False for pages that were phone-width even before
   * the mobile-first change (BookingsPage, BookingPage's empty state). */
  allowWide?: boolean;
}

/** The outer chrome shared by every top-level page: full-height brand
 * background, a decorative radial-gradient glow in the top-left corner, and
 * a centered max-w-7xl column (max-w-md with `narrow`) that fades/slides in on mount. Only owns the
 * shell — each page still renders its own PageHeader/section/etc as
 * children. Previously hand-copied verbatim across ~25 page files. */
export function PageShell({ children, minWidth0 = false, narrow: narrowRequested = false, allowWide = true }: PageShellProps) {
  const minW0 = minWidth0 ? "min-w-0 " : "";
  const wideToggle = narrowRequested && allowWide;
  /** Wide format chosen (and the screen is wide enough): show the page as before the mobile-first change. */
  const wideActive = useWideLayoutActive();
  const narrow = narrowRequested && !(wideToggle && wideActive);
  return (
    <MinWidth0Context.Provider value={minWidth0}>
      <NarrowContext.Provider value={narrow}>
        <WideToggleContext.Provider value={wideToggle}>
          <div className={`relative flex h-svh flex-col overflow-hidden bg-brand-50 px-4 py-6 text-brand-900 ${narrow ? "" : "sm:px-6 lg:px-8"}`}>
            <div
              className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_0%,theme(colors.brand.100),transparent_45%)]"
              aria-hidden="true"
            />
            <div className={`mx-auto flex ${minW0}min-h-0 w-full ${narrow ? "max-w-md" : "max-w-7xl"} flex-1 flex-col gap-6`}>
              <motion.main {...fadeInUp} className={`flex ${minW0}min-h-0 flex-1 flex-col`}>
                {children}
              </motion.main>
            </div>
          </div>
        </WideToggleContext.Provider>
      </NarrowContext.Provider>
    </MinWidth0Context.Provider>
  );
}
