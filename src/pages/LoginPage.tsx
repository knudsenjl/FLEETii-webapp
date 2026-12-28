// The public entry point ("/" when logged out — see RootRoute in App.tsx).
// Handles username/password sign-in via Supabase Auth, "remember me" (both
// the username, stored directly in localStorage, and the session-persistence
// choice handled by lib/supabase.ts), and a "forgot password" reset-email
// flow. On success it does NOT navigate manually — AuthContext's
// onAuthStateChange listener picks up the new session and RootRoute
// redirects once the profile has loaded too, avoiding a flash to the wrong
// page.
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setRememberMe, supabase } from "../lib/supabase";
import { fetchCostumerDeactivatedAt, useAuth } from "../contexts/AuthContext";
import { FleetiiLogo } from "../components/FleetiiLogo";
import { TypingHeader } from "../components/TypingHeader";
import { InlinePopup } from "../components/InlinePopup";
import { ClickOutsideOverlay } from "../components/ClickOutsideOverlay";
import { Button } from "../components/Button";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { ANTI_CLONING_NOTICE } from "../lib/legal";
import { reportClientError } from "../lib/reportClientError";

/** Placeholder for a possible future multi-step login flow; today there's only one step. */
type Step = { name: "credentials" };

/** Shown for any signInWithPassword failure (wrong credentials, or a supabase-js auth-lock race — see `loading`'s own comment below and AuthContext.tsx's `loading` field for the two such races now closed by disabling submit on `loading`; errorDetail below still surfaces the raw message in case a new one shows up). Deliberately generic regardless of the real cause, same reasoning as before this was pulled into a named constant. */
const CREDENTIALS_ERROR_MESSAGE = "Login fejlede - tjek venligst brugernavn og adgangskode, og prøv igen";

/**
 * Turns a resetPasswordForEmail error into a readable Danish message.
 *
 * Supabase Auth answers a failed mail send (e.g. its custom SMTP login being rejected with 535, seen 2026-12-02) with a bare 500, which
 * supabase-js surfaces as the message "{}". Server-side failures therefore get a fixed text pointing at support instead of the raw message;
 * the real cause is in the Supabase auth logs (path /recover). Rate limiting (429) gets its own hint; anything else keeps its raw message.
 */
function describeResetError(error: { message?: string; status?: number }): string {
  const raw = (error.message ?? "").trim();
  if (error.status === 429) {
    return "Der er sendt for mange nulstillingsmails på kort tid. Vent et par minutter, og prøv igen.";
  }
  if ((error.status ?? 0) >= 500 || raw === "" || raw === "{}") {
    return "Kunne ikke sende nulstillingsmail – mailserveren afviste afsendelsen. Prøv igen senere, eller kontakt FLEETii support.";
  }
  return `Kunne ikke sende nulstillingsmail: ${raw}`;
}

/** The login form. Renders unauthenticated at "/" (see RootRoute) and also reachable, unauthenticated, via LoginPage's own "i" about-button linking to /about. */
export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  /** Present only when this page was reached via a browser back-navigation from AboutPage (the "i" button below) — see its own comment. Wins over the remembered-username effect just below, so a username just typed isn't clobbered by whatever's in localStorage. Holds the username ONLY: history state is kept by the browser across reloads and in session restore (on disk) and is readable by any script on the page, so a password must never be put there (code review 2026-12-27, H6). `password` is only read to detect, and wipe, an entry left by an older app version. */
  const formSnapshot = (location.state as { formSnapshot?: { username: string; password?: string } } | null)?.formSnapshot ?? null;
  // `loading`: true until AuthContext has applied its first auth state
  // (supabase-js's INITIAL_SESSION on mount, see AuthContext.tsx), AND while either of
  // AuthContext's forced-sign-out paths (idle timeout, deactivated costumer)
  // has its own supabase.auth.signOut() in flight. Supabase-js serializes
  // ALL auth calls (getSession, signInWithPassword, signOut, token refresh)
  // behind one internal lock, so submitting while any of those is still in
  // flight — a cold page load slower than usual, or retyping credentials
  // right after the idle-timeout message appears — queues signInWithPassword
  // behind it and can surface as a failure that isn't actually about the
  // entered credentials (this was the "first attempt after a fresh page load
  // / after an idle-timeout sometimes wrongly fails, retry immediately
  // succeeds" investigation). Disabling submit until loading is false closes
  // that race outright instead of working around its symptom.
  const { deactivationMessage, clearDeactivationMessage, idleTimeoutMessage, clearIdleTimeoutMessage, loading } = useAuth();
  const [step] = useState<Step>({ name: "credentials" });
  const [username, setUsername] = useState(formSnapshot?.username ?? "");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMeState] = useState(true);
  /** Toggles the anti-cloning clause popup below the copyright line — see ANTI_CLONING_NOTICE's own comment for why this same clause is shared with AboutPage.tsx's identical copyright line. */
  const [showCopyrightNotice, setShowCopyrightNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The real signInWithPassword error's own message, shown alongside the generic text above on EVERY failed attempt (including the first — see handleCredentialsSubmit; this used to wait for a second consecutive failure, but that hid the very first occurrence of an intermittent fault, which is exactly the data point needed to spot a pattern). The generic error text never reveals whether a failure is genuinely bad credentials or something else (network/CORS/the getSession()-race above); surfacing the raw detail lets that be diagnosed straight from the UI, without needing devtools open to read the console.error below. */
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);

  /** Wipes a password an older app version stored in this history entry (see formSnapshot), keeping just the username. Runs once on mount. */
  useEffect(() => {
    if (formSnapshot && "password" in formSnapshot) {
      navigate(location.pathname, { replace: true, state: { formSnapshot: { username: formSnapshot.username } } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount, on purpose
  }, []);

  useEffect(() => {
    // Skipped when restoring from formSnapshot — the just-typed username
    // (possibly not the remembered one) already won above, and this would
    // otherwise silently replace it with whatever's in localStorage.
    if (formSnapshot) return;
    try {
      const stored = localStorage.getItem("fleetii_remember_username");
      if (stored) {
        setUsername(stored);
      } else {
        setRememberMeState(false);
      }
    } catch (_) {
      /* ignore */
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Covers the case where a costumer was deactivated while this tab already
  // had an open session — AuthContext force-signs-out the moment its own
  // profile reload notices (initial load, auth-state change, or a
  // background token refresh) and leaves this message behind, since the
  // sign-out already landed here (at "/") by the time it's read.
  useEffect(() => {
    if (deactivationMessage) {
      setError(deactivationMessage);
      clearDeactivationMessage();
    }
  }, [deactivationMessage, clearDeactivationMessage]);

  // Same idea as the deactivationMessage effect above, for AuthContext's
  // idle-timeout tracker — the sign-out already happened by the time this
  // message is read here.
  useEffect(() => {
    if (idleTimeoutMessage) {
      setError(idleTimeoutMessage);
      clearIdleTimeoutMessage();
    }
  }, [idleTimeoutMessage, clearIdleTimeoutMessage]);

  /** Validates the form, remembers the username/session-mode if requested, and signs in via Supabase Auth. Errors are shown inline; a successful sign-in is picked up by AuthContext, not handled here. */
  async function handleCredentialsSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorDetail(null);

    // Belt-and-suspenders alongside the submit button's own disabled={loading}
    // below — a disabled button already stops the browser from submitting
    // via Enter, but this guards handleCredentialsSubmit itself regardless
    // of how it gets called.
    if (loading) return;

    if (!username || !password) {
      setError("Indtast både brugernavn og adgangskode.");
      return;
    }

    setSubmitting(true);
    setRememberMe(rememberMe);

    try {
      if (rememberMe) {
        localStorage.setItem("fleetii_remember_username", username);
      } else {
        localStorage.removeItem("fleetii_remember_username");
      }
    } catch (_) {
      // ignore storage errors
    }

    try {
      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
        email: username,
        password,
      });

      if (signInError) {
        // Logged so a login failure that ISN'T actually bad credentials
        // (network/CORS issue, restricted browser environment, etc.) is
        // distinguishable in devtools — the message shown to the user is
        // always the same generic Danish text regardless of the real cause,
        // but the raw message is also surfaced inline (errorDetail) on
        // every attempt, including the first — see its own comment above
        // for why.
        console.error("[login] signInWithPassword failed:", signInError);
        setErrorDetail(signInError.message);
        setError(CREDENTIALS_ERROR_MESSAGE);
        setSubmitting(false);
        return;
      }

      // Checked here, right after sign-in, rather than relying solely on
      // AuthContext's own async profile load (below) — that load races
      // against this function returning, so a deactivated costumer's user
      // would otherwise see a brief flash of a signed-in app before being
      // kicked back out.
      const deactivatedAt = await fetchCostumerDeactivatedAt(signInData.user.id);
      if (deactivatedAt) {
        // This device only — see AuthContext's signOut.
        await supabase.auth.signOut({ scope: "local" });
        setError("Din virksomheds adgang er blokeret. Kontakt FLEETii for detaljer.");
        setSubmitting(false);
        return;
      }

      // No department to reset any more: every page starts in the
      // Hjemmeafdeling (a sysadm: "Alle") by itself — see lib/pageScope.ts.

      // AuthProvider's onAuthStateChange listener picks up the new session,
      // loads the profile, and RootRoute redirects once both are ready —
      // no manual navigation here, so there's no flash to the wrong page.
    } catch {
      setError("Login fejlede. Prøv igen senere.");
      setSubmitting(false);
    }
  }

  /**
   * Sends a Supabase password-reset email to the entered username/email. Requires a non-empty username field (used as the recipient) but no password.
   *
   * redirectTo is the site the user is actually on (app.fleetii.dk / dev.fleetii.dk / localhost), so the emailed link always leads back to the right
   * environment. Without it Supabase falls back to the project's own "Site URL" setting, which on production was still the default
   * http://localhost:3000, so every reset link pointed at the user's own machine (2026-09-24). Supabase only honours redirectTo if it matches the
   * project's Auth "Redirect URLs" allow-list (e.g. https://app.fleetii.dk/**); otherwise it silently falls back to Site URL again.
   */
  async function handleForgotPassword() {
    setError(null);
    setResetMessage(null);

    if (!username) {
      setError("Indtast din e-mail for at nulstille adgangskoden.");
      return;
    }

    setResetSubmitting(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(username, {
      redirectTo: window.location.origin,
    });
    setResetSubmitting(false);

    if (resetError) {
      console.error("resetPasswordForEmail failed:", resetError);
      // Supabase Auth sends this mail itself, so only the browser learns it failed: tell support. A wrong
      // address or rate limit (4xx) is the user's own business; only server-side failures are reported.
      if ((resetError.status ?? 0) >= 500 || !resetError.message?.trim() || resetError.message.trim() === "{}") {
        reportClientError("password-reset", `resetPasswordForEmail fejlede (status ${resetError.status ?? "ukendt"})`, {
          supabaseBesked: resetError.message,
          modtagerdomæne: username.split("@")[1] ?? "(ukendt)",
        });
      }
      setError(describeResetError(resetError));
      return;
    }

    setResetMessage("Vi har sendt en mail med et link til at nulstille din adgangskode.");
  }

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
        <TypingHeader
          as="h1"
          text="Velkommen til FLEETii"
          className="text-center text-xl font-semibold text-brand-800 sm:text-2xl"
        />
      </div>

      <div
        // Reservationsdetaljer look (user request 2026-12-23): the white panel's 24 px radius and soft shadow, stacked fields, a filled pill "Log ind".
        className="animate-login-panel-in w-full max-w-sm shrink-0 overflow-hidden rounded-[24px] bg-white shadow-[0_6px_24px_rgba(12,29,47,0.10)]"
      >
        <div className="relative px-5 pt-4 pb-5">
          <button
            type="button"
            onClick={() => {
              // Snapshot the typed username onto THIS page's own history
              // entry (replace, not push) right before navigating away — same
              // fix as ReservationPage's formSnapshot, so a browser
              // back-navigation from AboutPage doesn't lose it (AboutPage
              // has no back button of its own, only the browser's). Never
              // the password: see formSnapshot's comment.
              navigate(location.pathname, { replace: true, state: { formSnapshot: { username } } });
              navigate("/about");
            }}
            aria-label="Om FLEETii"
            className="tap-target-44 absolute top-3 right-3 flex h-8 w-8 items-center justify-center rounded-full border border-brand-200 bg-white font-serif text-base font-bold text-brand-700 italic transition hover:bg-brand-100"
          >
            i
          </button>

            {step.name === "credentials" && (
              <form
                key="credentials"
                onSubmit={handleCredentialsSubmit}
                className="animate-step-in flex flex-col gap-3"
              >
                <h2 className="flex min-h-8 items-center text-base font-semibold text-brand-900">Log ind</h2>

                <label className="flex flex-col gap-1">
                  <span className="text-xs text-brand-500">Brugernavn / e-mail</span>
                  <div className="relative">
                    {/* Same text-sm field look as every other form (user decision 2026-12-24); iOS Safari's zoom on focus is stopped by src/lib/iosFocusZoom.ts instead of a 16 px font. */}
                    <input
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="dig@virksomhed.dk"
                      className={`${STACKED_INPUT_CLASS} pr-11`}
                    />
                    {username && (
                      <button
                        type="button"
                        onClick={() => setUsername("")}
                        aria-label="Ryd brugernavn"
                        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-brand-400 transition hover:text-brand-600"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                          <path d="M18 6 6 18" />
                          <path d="M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs text-brand-500">Adgangskode</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={STACKED_INPUT_CLASS}
                  />
                </label>

                <label className="flex min-h-11 items-center gap-2 text-sm text-brand-700">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMeState(e.target.checked)}
                    className="h-4 w-4 rounded border-brand-300 text-brand-600 focus:ring-2 focus:ring-accent-500/30"
                  />
                  Husk mig
                </label>

                {error && (
                  <p
                    role="alert"
                    className="animate-fade-in rounded-[10px] bg-red-50 px-3 py-2 text-sm text-red-700"
                  >
                    {error}
                    {errorDetail && (
                      <span className="mt-1 block text-xs text-red-500">Detaljer: {errorDetail}</span>
                    )}
                  </p>
                )}

                {resetMessage && (
                  <p
                    role="status"
                    className="animate-fade-in rounded-[10px] bg-accent-50 px-3 py-2 text-sm text-accent-700"
                  >
                    {resetMessage}
                  </p>
                )}

                <Button pill variant="primary" type="submit" disabled={submitting || loading} className="mt-1 w-full text-sm">
                  {submitting ? "Logger ind…" : loading ? "Indlæser…" : "Log ind"}
                </Button>

                {/* Deliberately placed AFTER the submit button (and as a plain
                    text link, not a bordered button) rather than beside the
                    password field — some password-manager auto-login features
                    (e.g. True Key) locate "the button to click" after
                    autofilling credentials by scanning for the first
                    button-like element below the password field, which used
                    to be this one instead of the real submit button, silently
                    firing a password-reset email on every autofilled login. */}
                <button
                  type="button"
                  onClick={() => void handleForgotPassword()}
                  disabled={resetSubmitting}
                  className="min-h-11 text-center text-sm font-medium text-brand-600 hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {resetSubmitting ? "Sender…" : "Skift adgangskode"}
                </button>
              </form>
            )}

        </div>
      </div>

      <div className="mt-6 flex justify-center">
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowCopyrightNotice((prev) => !prev)}
            className="text-xs text-brand-400 underline decoration-dotted underline-offset-2 transition hover:text-brand-600"
          >
            © {new Date().getFullYear()} FLEETii. Alle rettigheder forbeholdes.
          </button>
          {showCopyrightNotice && (
            <ClickOutsideOverlay onClick={() => setShowCopyrightNotice(false)} />
          )}
          <InlinePopup visible={showCopyrightNotice} position="top" message={ANTI_CLONING_NOTICE} />
        </div>
      </div>
    </div>
  );
}
