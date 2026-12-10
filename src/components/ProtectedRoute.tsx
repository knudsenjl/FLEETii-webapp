// Route guard used in App.tsx's route table: gates every non-public route
// behind "must be logged in", "must have set a real password" (not still on
// the shared default from create-user.mts), and, for admin-only routes,
// "must have role admin or sysadm" (requireAdmin) or, for a route
// restricted to one exact role (the three per-role settings pages, the
// sysadm dashboard), "must have exactly this role" (requireRole —
// unlike requireAdmin, "sysadm" does NOT satisfy requireRole="admin",
// and vice versa). This is the app's client-side authorization boundary —
// the corresponding server-side boundary is Supabase RLS
// (supabase/rls_policies.sql) plus the requireAdmin() check in
// netlify/functions/_shared/serverAuth.ts for the Netlify Functions.
import { useEffect } from "react";
import type { ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isAnyAdmin, isReceptionist } from "../lib/roles";
import { AppLoadingScreen } from "./AppLoadingScreen";
import { Modal } from "./Modal";

/** Shown when a user's role doesn't satisfy a route's requireAdmin/requireRole check. Auto-redirects to "/" after 5 seconds. Deliberately role-agnostic wording — this guards routes restricted to admins, to "sysadm" exactly, and (for the per-role settings pages) to "user" exactly, so it can't claim the page is "for administrators" when that isn't always true. Exported so UserDetailsPage.tsx can render the identical denial UI for its own route-param-aware check (a plain "user" requesting someone ELSE's ":userId") — something ProtectedRoute itself can't express, since it has no knowledge of route params. */
export function ForbiddenNotice() {
  const navigate = useNavigate();

  useEffect(() => {
    const timeout = setTimeout(() => navigate("/", { replace: true }), 5000);
    return () => clearTimeout(timeout);
  }, [navigate]);

  return (
    <Modal>
      <p className="text-center text-sm font-medium text-brand-800">
        Du har ikke tilladelse til at tilgå denne side.
      </p>
    </Modal>
  );
}

/**
 * Wraps a route element: shows a loading placeholder while the initial auth
 * check runs, redirects to "/" if there's no session, forces a session that
 * still has must_change_password set OR came from a "reset password" email
 * link (isPasswordRecovery — see AuthContext.tsx) to "/set-password" (before
 * anything else, including admin routes), shows ForbiddenNotice if
 * `requireAdmin` is set and the user's profile role isn't "admin" or
 * "sysadm" (the latter is a superset of "admin" — see App.tsx's
 * RootRoute) — or if `requireRole` is set and the role isn't exactly that
 * value (unlike requireAdmin, no superset here — e.g. requireRole="admin"
 * rejects "sysadm" too) — and otherwise renders `children` normally.
 * `allowReceptionist` widens `requireAdmin` to also let the "receptionist"
 * role in — only the drop-in routes use it (2026-12-08).
 */
export function ProtectedRoute({
  children,
  requireAdmin = false,
  requireRole,
  allowReceptionist = false,
}: {
  children: ReactNode;
  requireAdmin?: boolean;
  requireRole?: string;
  allowReceptionist?: boolean;
}) {
  const { loading, isFullyAuthenticated, profile, mustChangePassword, isPasswordRecovery } = useAuth();
  const location = useLocation();

  if (loading) {
    return <AppLoadingScreen />;
  }

  if (!isFullyAuthenticated) {
    return <Navigate to="/" replace />;
  }

  if ((mustChangePassword || isPasswordRecovery) && location.pathname !== "/set-password") {
    return <Navigate to="/set-password" replace />;
  }

  if (requireAdmin && !isAnyAdmin(profile?.role) && !(allowReceptionist && isReceptionist(profile?.role))) {
    return <ForbiddenNotice />;
  }

  if (requireRole !== undefined && profile?.role !== requireRole) {
    return <ForbiddenNotice />;
  }

  return <>{children}</>;
}
