// The FLEETii wordmark image, optionally clickable to jump to the user's
// role-appropriate home page. Used standalone on the loading/login screens
// (plain image). The markup itself lives in FleetiiLogoView.tsx (props-only,
// shipped in the design system library); this wrapper adds the router/auth
// wiring for linkToHome.
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
// Same per-role start page as App.tsx's RootRoute (one shared helper since 2026-12-08).
import { homePathForRole } from "../lib/roles";
import { FleetiiLogoView } from "./FleetiiLogoView";

interface FleetiiLogoProps {
  className?: string;
  /** When true, clicking the logo navigates to the role-appropriate home page. */
  linkToHome?: boolean;
}

/** Renders the FLEETii logo image, wrapped in a nav button when linkToHome is set. */
export function FleetiiLogo({ className = "h-10 w-auto", linkToHome = false }: FleetiiLogoProps) {
  const navigate = useNavigate();
  const { profile } = useAuth();
  return (
    <FleetiiLogoView
      className={className}
      onClick={linkToHome ? () => navigate(homePathForRole(profile?.role)) : undefined}
    />
  );
}
