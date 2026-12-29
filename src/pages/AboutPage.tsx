// The only deliberately public page ("/about" — reachable both from
// LoginPage before signing in and from every other page's "i" header
// button). Static company/product info plus links to the four role manuals
// (Bruger, Administrator, Sysadm, Receptionist), contact details and the app's version;
// PageHeader itself handles showing/hiding "Log ud" and the role/afdeling
// row based on whether the visitor is actually logged in.
import { useState } from "react";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { ClickOutsideOverlay } from "../components/ClickOutsideOverlay";
import { InlinePopup } from "../components/InlinePopup";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard } from "../components/TileCard";
import { DetailRow } from "../components/DetailRow";
import { BookIcon, ChevronRightIcon, MailIcon, UsersIcon } from "../components/LineIcons";
import { useAuth } from "../contexts/AuthContext";
import { isAnyAdmin, isSysadm, isReceptionist } from "../lib/roles";
import { ANTI_CLONING_NOTICE } from "../lib/legal";
import { APP_VERSION_INFO } from "../lib/appVersion";

/**
 * Static "About FLEETii" page: product description, Brugermanual/
 * Administratormanual/Sysadm-manual/Receptionistmanual links, and contact info.
 * Content is static Danish copy — no data fetching. Each manual link comes
 * from its own env var (VITE_BRUGERMANUAL_URL/VITE_ADMINMANUAL_URL/
 * VITE_FLEETIIMANUAL_URL/VITE_RECEPTIONISTMANUAL_URL, same VITE_ convention as VITE_SUPABASE_URL — see
 * .env.example) rather than being hardcoded, so a button is simply omitted
 * when its var is unset instead of linking to a placeholder.
 *
 * Each var is a SITE-RELATIVE path to a self-hosted static file under
 * public/manualer/ (e.g. "/manualer/fleetii-manual-bruger.html"), NOT
 * an external link — switched away from claude.ai artifact URLs since
 * published artifacts start private and aren't reliably viewable by a real
 * customer who isn't logged into the account that created them. A relative
 * path works fine as an href here (resolves against the current page), but
 * create-user.mts's welcome email needs to prefix it with the site's own
 * base URL first — see that file's own doc comment.
 *
 * VITE_BRUGERMANUAL_URL is shared with create-user.mts's welcome-email
 * link — same manual, one source of truth.
 *
 * Administratormanual/Sysadm-manual are further gated by the viewer's role
 * (profile?.role from useAuth()) — irrelevant to a regular Bruger, and
 * profile is null for an anonymous visitor reaching this page from
 * LoginPage, so both stay hidden for them too. Administratormanual shows
 * for "admin" AND "sysadm" (a sysadm is a superset of admin and still
 * administers departments day-to-day); Sysadm-manual shows only for
 * "sysadm". Brugermanual has no gate, except that a "receptionist" sees only
 * their own Receptionistmanual (VITE_RECEPTIONISTMANUAL_URL, 2026-12-08) —
 * the same single manual their welcome email links to. "admin" and "sysadm"
 * see the Receptionistmanual too (user decision 2026-12-29), so they can help
 * their receptionists; their welcome emails don't link to it.
 *
 * fleetiiAdministratormanualUrl/VITE_FLEETIIMANUAL_URL keep their original
 * names (matching the untouched public/manualer/ filename) even though the
 * role and its button text are now "sysadm" — only the visible label
 * changed, not this asset's identity.
 */
export function AboutPage() {
  const { profile } = useAuth();
  /** Toggles the anti-cloning clause popup below the copyright line — see ANTI_CLONING_NOTICE's own comment for why this same clause is shared with LoginPage.tsx's identical copyright line. */
  const [showCopyrightNotice, setShowCopyrightNotice] = useState(false);
  const brugerguideUrl = import.meta.env.VITE_BRUGERMANUAL_URL;
  const administratormanualUrl = import.meta.env.VITE_ADMINMANUAL_URL;
  const fleetiiAdministratormanualUrl = import.meta.env.VITE_FLEETIIMANUAL_URL;
  const receptionistmanualUrl = import.meta.env.VITE_RECEPTIONISTMANUAL_URL;
  const viewerIsReceptionist = isReceptionist(profile?.role);
  /** The manuals this viewer may open (see the gating rules in this component's doc comment), in display order; a manual whose env var is unset is left out. */
  const manualLinks = [
    { label: "Brugermanual", url: !viewerIsReceptionist ? brugerguideUrl : undefined },
    { label: "Administratormanual", url: isAnyAdmin(profile?.role) ? administratormanualUrl : undefined },
    { label: "Sysadm-manual", url: isSysadm(profile?.role) ? fleetiiAdministratormanualUrl : undefined },
    { label: "Receptionistmanual", url: viewerIsReceptionist || isAnyAdmin(profile?.role) ? receptionistmanualUrl : undefined },
  ].filter((link): link is { label: string; url: string } => Boolean(link.url));

  return (
    <PageShell>
      <PageHeader title="Om FLEETii" />

      {/* Reservationsdetaljer look (user request 2026-12-23): the white panel holding the product card (intro + Hvem bruger FLEETii), the Manualer card, the Kontakt card, and the version and copyright at the bottom. */}
      <SheetPanel>

        {/* One card for the product text (user request 2026-12-23: the intro moved in here, above "Hvem bruger FLEETii"). */}
        <TileCard>
          <p className="text-sm text-brand-700">
            FLEETii er den digitale nøgle- og flådestyringsløsning, der giver jeres organisation nøglefri adgang til flåden, fleksible bookinger,
            forhindre uønsket anvendelse, realtidsdata og et fuldt overblik — uden besvær med fysiske nøgler.
          </p>
          {/* "Hvem bruger FLEETii" with the people icon at its right, like a TileCard title row (user request 2026-12-23: no "FLEETii" card title). */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <h3 className="text-base font-semibold text-brand-900">Hvem bruger FLEETii</h3>
            <UsersIcon className="h-[22px] w-[22px] shrink-0 text-brand-500" />
          </div>
          <p className="text-sm text-brand-700">FLEETii understøtter flådeadministratorer, køretøjsbrugere og receptionister i din organisation.</p>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold text-brand-800">Administratorer</h3>
            <p className="text-sm text-brand-700">
              Gennem flådeadministrationen får du overblik over, hvor jeres køretøjer befinder sig geografisk, og du kan som administrator få indblik i
              væsentlige faktorer, som eksempelvis drivmiddelniveau. Herudover kan du foretage bookinger for dine brugere m.m.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold text-brand-800">Brugere af køretøjerne</h3>
            <p className="text-sm text-brand-700">
              Her kan du se dine aktuelle reservationer (næste og kommende). Herudover kan du bl.a. låse din reserverede bil op direkte fra din mobil
              uden adgang til den fysiske bilnøgle, og låse den under brugen af bilen og ved afslutning af reservationen.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold text-brand-800">Receptionister</h3>
            <p className="text-sm text-brand-700">
              Her kan du booke køretøjer til besøgende uden en FLEETii-bruger, fx til en prøvetur. Gæsten får en email med et link, hvor køretøjet kan
              låses op og låses i reservationens periode.
            </p>
          </div>
        </TileCard>

        {/* Manualer as a card under the "Hvem bruger FLEETii" card, always open (user request 2026-12-27: no more pop-up menu): one row per manual this viewer may open, each in a new tab. */}
        {manualLinks.length > 0 && (
          <TileCard title="Manualer" icon={<BookIcon />}>
            <div className="-mx-[14px] -mb-3 flex flex-col divide-y divide-brand-100 border-t border-brand-100">
              {manualLinks.map(({ label, url }) => (
                <a
                  key={label}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center justify-between gap-3 px-[14px] text-sm font-medium text-brand-900"
                >
                  {label}
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-brand-500" />
                </a>
              ))}
            </div>
          </TileCard>
        )}

        <TileCard title="Kontakt" icon={<MailIcon />}>
          <div className="flex flex-col gap-2">
            <DetailRow label="Firma">FLEETii · CVR 31 98 30 37</DetailRow>
            <DetailRow label="Adresse">Stokagervej 8D, 8240 Risskov</DetailRow>
            <DetailRow label="Telefon">
              <a href="tel:+4570608689" className="underline-offset-2 hover:underline">
                +45 70 60 86 89
              </a>
            </DetailRow>
            <DetailRow label="E-mail">
              <a href="mailto:info@fleetii.dk" className="underline-offset-2 hover:underline">
                info@fleetii.dk
              </a>
            </DetailRow>
          </div>
        </TileCard>

        {/* The app's version (see lib/appVersion.ts) — the number people quote in support questions, with the exact build (commit, date) underneath for us. */}
        <div className="mt-auto pt-2 text-center">
          {/* One line (user request 2026-12-23, to save height): "Version 1.x · Build abc1234 · date"; no "Testmiljø" here (user request 2026-12-23: the yellow staging bar at the top already says it), the build part small and light. */}
          <p className="text-sm text-brand-700">
            <span className="font-semibold">Version {APP_VERSION_INFO.version}</span>
            <span className="text-xs text-brand-400">
              {" "}
              · Build {APP_VERSION_INFO.commit ? `${APP_VERSION_INFO.commit} · ` : ""}
              {APP_VERSION_INFO.builtOn}
            </span>
          </p>
        </div>

        {/* Proprietary notice — the only real recourse if the UI/workflow is cloned is having asserted ownership somewhere; see the repo's own LICENSE file for the full terms. */}
        <div className="flex justify-center">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowCopyrightNotice((prev) => !prev)}
              className="text-center text-xs text-brand-400 underline decoration-dotted underline-offset-2 transition hover:text-brand-600"
            >
              © {new Date().getFullYear()} FLEETii. Alle rettigheder forbeholdes.
              <br />
              Uautoriseret kopiering eller efterligning af FLEETii er ikke tilladt.
            </button>
            {showCopyrightNotice && <ClickOutsideOverlay onClick={() => setShowCopyrightNotice(false)} />}
            <InlinePopup visible={showCopyrightNotice} position="top" message={ANTI_CLONING_NOTICE} />
          </div>
        </div>
      </SheetPanel>
    </PageShell>
  );
}
