// Forced "set a real password" page ("/set-password"). Reached two ways —
// ProtectedRoute/RootRoute (see App.tsx) send a session here before
// anywhere else in the app, admin routes included, if EITHER is true:
// (1) it's still on the random temporary password from create-user.mts's
// welcome email (app_metadata.must_change_password), or (2) it's a "reset password" email
// link's session (AuthContext.tsx's isPasswordRecovery) — Supabase signs
// the user in the moment that link's tokens land in the URL, WITHOUT
// changing the password, so without this gate a recovery-email click would
// just log someone in with their unchanged old password.
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { FleetiiLogo } from "../components/FleetiiLogo";
import { Button } from "../components/Button";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { callFunction } from "../lib/callFunction";

const MIN_PASSWORD_LENGTH = 8;

/**
 * Lets the current user set a real password via complete-password-change.mts,
 * which sets it AND clears app_metadata.must_change_password (a server-only
 * field the client can't clear itself — harmless when it was already false,
 * e.g. for a password-recovery session) in one step, then refreshes the session so ProtectedRoute/RootRoute see the change
 * immediately — no manual log-out/in required. Also clears
 * isPasswordRecovery so a recovery session doesn't get bounced right back
 * here after navigating away. The account's username (its e-mail) is shown
 * above the password fields, read-only (user request 2026-12-30).
 */
export function SetPasswordPage() {
  const { session, refreshProfile, clearPasswordRecovery, isPasswordRecovery } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Adgangskoden skal være mindst ${MIN_PASSWORD_LENGTH} tegn.`);
      return;
    }
    if (password !== confirmPassword) {
      setError("Adgangskoderne er ikke ens.");
      return;
    }

    setIsSubmitting(true);

    // The server sets the password AND clears must_change_password in one
    // step (see complete-password-change.mts for why it's no longer a
    // client-side supabase.auth.updateUser() call followed by a flag-only
    // request).
    try {
      const response = await callFunction("complete-password-change", { body: { password } });
      if (!response.ok) {
        const result = response.data as { error?: string };
        setError(result.error ?? "Kunne ikke fuldføre adgangskodeskiftet.");
        setIsSubmitting(false);
        return;
      }
    } catch {
      setError("Kunne ikke kontakte serveren. Prøv igen senere.");
      setIsSubmitting(false);
      return;
    }

    await refreshProfile();
    clearPasswordRecovery();
    setIsSubmitting(false);
    navigate("/");
  };

  return (
    <div className="flex h-svh flex-col items-center justify-center overflow-y-auto bg-brand-50 px-5 py-10 sm:px-6">
      <div
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(circle_at_50%_0%,theme(colors.brand.100),transparent_60%)]"
        aria-hidden="true"
      />

      <div
        className="animate-login-head-in mb-8 flex flex-col items-center gap-3 sm:mb-10"
      >
        <FleetiiLogo className="h-14 w-auto sm:h-16" />
      </div>

      <div
        // Same card as LoginPage.tsx (Reservationsdetaljer look, user request 2026-12-23): the white panel's 24 px radius and soft shadow, stacked fields, a filled pill button.
        className="animate-login-panel-in w-full max-w-sm shrink-0 overflow-hidden rounded-[24px] bg-white shadow-[0_6px_24px_rgba(12,29,47,0.10)]"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3 px-5 pt-4 pb-5">
          <h2 className="flex min-h-8 items-center text-base font-semibold text-brand-900">Vælg en adgangskode</h2>
          <p className="text-sm text-brand-600">
            {isPasswordRecovery
              ? "Vælg en ny adgangskode for at fortsætte."
              : "Din konto blev oprettet med en midlertidig adgangskode. Vælg din egen adgangskode for at fortsætte."}
          </p>

          {/* The username being given a password: read-only, same label as on LoginPage. A real field with autoComplete="username" (not plain text), so the browser's password manager saves the new password under the right account. */}
          <label className="flex flex-col gap-1">
            <span className="text-xs text-brand-500">Brugernavn / e-mail</span>
            <input type="text" readOnly autoComplete="username" value={session?.user.email ?? ""} className={STACKED_INPUT_CLASS} />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-brand-500">Ny adgangskode</span>
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              // Same text-sm field look as every other form (iOS focus zoom is handled by src/lib/iosFocusZoom.ts).
              className={STACKED_INPUT_CLASS}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-brand-500">Bekræft adgangskode</span>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              // Same text-sm field look as every other form (iOS focus zoom is handled by src/lib/iosFocusZoom.ts).
              className={STACKED_INPUT_CLASS}
            />
          </label>

          {error && (
            <p role="alert" className="animate-fade-in rounded-[10px] bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <Button pill variant="primary" type="submit" disabled={isSubmitting} className="mt-1 w-full text-sm">
            {isSubmitting ? "Gemmer…" : "Gem adgangskode"}
          </Button>
        </form>
      </div>
    </div>
  );
}
