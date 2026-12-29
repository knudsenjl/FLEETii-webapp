// The header's top row: the FLEETii logo and the round icon buttons (Log ud,
// Tilbage, Genindlæs, wide format, Indstillinger, Om FLEETii). Split out of
// PageHeaderView.tsx (code review 2026-12-27, L23); props-only like it.
import { useState } from "react";
// Type-only: erased at build time, so this does not load AuthContext/Supabase.
import type { Profile } from "../contexts/AuthContext";
import { homePathForRole, isDepartmentAdmin, isSysadm } from "../lib/roles";
import { GearIcon, NarrowIcon, WidenIcon } from "./LineIcons";
import { FleetiiLogoView } from "./FleetiiLogoView";
import { ClickOutsideOverlay } from "./ClickOutsideOverlay";

/** One entry in the settings button's dropdown menu (admin/sysadm only — see settingsMenuItemsForRole). */
type SettingsMenuItem = { label: string; path: string };

/**
 * The settings destination(s) for a given `user_profiles.role`. A plain
 * "user" (any non-"admin"/"sysadm" role, including null/undefined,
 * matching formatRoleLabel's convention) has only one settings page
 * (personal — self-view of "/user-details/:ownUserId", see
 * UserDetailsPage.tsx), so the settings button navigates straight there —
 * no menu. "admin" has TWO: their own personal settings (same self-view
 * route) and Afdelingsindstillinger; "sysadm" has THREE: personal settings,
 * Afdelingsindstillinger (any customer's department, picked on the page) and
 * FLEETii-indstillinger — hence a small menu instead of a single destination. `ownUserId` is the
 * viewing user's own user_id (profile.user_id) — needed here since the
 * personal-settings destination is no longer a fixed path.
 */
function settingsMenuItemsForRole(role: string | null | undefined, ownUserId: string | undefined): SettingsMenuItem[] {
  const personalSettingsPath = `/user-details/${ownUserId}`;
  if (isSysadm(role)) {
    return [
      { label: "Brugerindstillinger", path: personalSettingsPath },
      // Added 2026-12-28 (user request): sysadm had no direct way to a
      // department's settings. The page asks for Kunde and Afdeling in its
      // title-bar filter first (SettingsAdminPage.tsx).
      { label: "Afdelingsindstillinger", path: "/department-settings" },
      { label: "FLEETii-indstillinger", path: "/settings-superadmin" },
    ];
  }
  if (isDepartmentAdmin(role)) {
    return [
      { label: "Brugerindstillinger", path: personalSettingsPath },
      { label: "Afdelingsindstillinger", path: "/department-settings" },
    ];
  }
  return [];
}

interface PageHeaderTopIconRowProps {
  /** Smaller logo (see PageHeaderView's `compact`). */
  compact: boolean;
  profile: Pick<Profile, "role" | "user_id"> | null;
  isFullyAuthenticated: boolean;
  signOut: () => Promise<void>;
  /** The wide-format switch (see PageHeaderProps.layoutToggle). */
  layoutToggle?: { wide: boolean; onToggle: () => void };
  /** A path, or -1 for Tilbage (see PageHeaderViewProps.onNavigate). */
  navigate: (to: string | number, options?: { replace?: boolean }) => void;
}

/** The logo and the top icon row (see the file comment); the logo goes to the role's home page. */
export function PageHeaderTopIconRow({ compact, profile, isFullyAuthenticated, signOut, layoutToggle, navigate }: PageHeaderTopIconRowProps) {
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const settingsMenuItems = settingsMenuItemsForRole(profile?.role, profile?.user_id);

  return (
    <div className="flex items-center justify-between gap-3">
      <FleetiiLogoView
        className={compact ? "h-6 w-auto shrink-0" : "h-8 w-auto shrink-0"}
        onClick={() => navigate(homePathForRole(profile?.role))}
      />
      {/* The top icon row (Log ud, Tilbage, Genindlæs, wide format, Indstillinger, Om FLEETii). UI rules: each round 36 px button gets an invisible 44 px tap area (tap-target-44 in index.css; gap-3 keeps neighbours' areas from overlapping), and no hover tooltips (no title attribute; aria-label names the button). */}
      <div className="flex items-center justify-end gap-3">
        {isFullyAuthenticated && (
          <button
            type="button"
            onClick={() => {
              // Every OTHER page redirects to "/" on its own the instant
              // isFullyAuthenticated flips false (ProtectedRoute's own
              // guard) — but AboutPage.tsx is the one deliberately public
              // route with no such guard, so signing out from there left
              // the admin stranded on /about, still logged out, with
              // nothing moving them back to the login screen. Navigating
              // explicitly here fixes that case without depending on
              // whichever page happened to render this button. Awaited
              // (not fire-and-forget) so isFullyAuthenticated has already
              // flipped false by the time we land on "/" — otherwise
              // RootRoute would see a still-authenticated profile there
              // for one render and bounce straight back to /admin or
              // /booking before the sign-out actually finished.
              void (async () => {
                await signOut();
                navigate("/", { replace: true });
              })();
            }}
            aria-label="Log ud"
            className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="M16 17l5-5-5-5" />
              <path d="M21 12H9" />
            </svg>
          </button>
        )}
        {isFullyAuthenticated && (
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Tilbage"
            className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
          </button>
        )}
        {/* Explicit reload — body is position:fixed (see index.css), so the
            actual page/document never scrolls and iOS's native
            pull-to-refresh has no scroll surface to hook onto here;
            confirmed this app-shell layout is genuinely incompatible with
            that gesture, not just an overscroll-behavior setting (see
            f1abec8's own commit message). A real window.location.reload(),
            one tap, works regardless of platform. Always shown (logged in
            or not), same as when this was first added — removed for a
            stretch, reinstated here right after Log ud. */}
        <button
          type="button"
          onClick={() => window.location.reload()}
          aria-label="Genindlæs siden"
          className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4.5 w-4.5">
            <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
            <path d="M3 21v-5h5" />
          </svg>
        </button>
        {/* Wide format on/off: an app-wide display choice, so it sits with the other app controls. Windows of 480 px+ only, like the phone frame (useFitsPhoneFrame) — on a phone the pages are always the phone layout (useWideLayout.ts). */}
        {layoutToggle && (
          <button
            type="button"
            onClick={layoutToggle.onToggle}
            aria-label={layoutToggle.wide ? "Vis som på mobil" : "Vis i bred visning"}
            aria-pressed={layoutToggle.wide}
            className="tap-target-44 hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100 min-[480px]:flex"
          >
            {layoutToggle.wide ? <NarrowIcon className="h-4.5 w-4.5" /> : <WidenIcon className="h-4.5 w-4.5" />}
          </button>
        )}
        {isFullyAuthenticated && (
          // z-[1001]: above Leaflet's map controls (z-index 1000) on the map pages.
          <div className="relative z-[1001]">
            <button
              type="button"
              onClick={() =>
                settingsMenuItems.length === 0
                  ? navigate(`/user-details/${profile?.user_id}`)
                  : setSettingsMenuOpen((open) => !open)
              }
              aria-label="Indstillinger"
              className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 transition hover:bg-brand-100"
            >
              <GearIcon className="h-4.5 w-4.5" />
            </button>
            {settingsMenuOpen && settingsMenuItems.length > 0 && (
              <>
                <ClickOutsideOverlay onClick={() => setSettingsMenuOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-2 w-56 overflow-hidden rounded-lg border border-brand-200 bg-white py-1 text-sm shadow-lg">
                  {settingsMenuItems.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        navigate(item.path);
                      }}
                      className="block w-full truncate px-3 py-2 text-left text-brand-700 transition hover:bg-brand-50"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={() => navigate("/about")}
          aria-label="Om FLEETii"
          className="tap-target-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 font-serif text-base font-bold italic text-brand-700 transition hover:bg-brand-100"
        >
          i
        </button>
      </div>
    </div>
  );
}
