/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  /** AboutPage.tsx's "Brugermanual" button + create-user.mts's welcome-email link — optional, button/email line omitted when unset. */
  readonly VITE_BRUGERMANUAL_URL?: string;
  /** AboutPage.tsx's "Administratormanual" button — optional, button omitted when unset. */
  readonly VITE_ADMINMANUAL_URL?: string;
  /** AboutPage.tsx's "Sysadm-manual" button — optional, button omitted when unset. */
  readonly VITE_FLEETIIMANUAL_URL?: string;
  /** AboutPage.tsx's "Receptionistmanual" button + the receptionist's welcome-email link — optional, omitted when unset. */
  readonly VITE_RECEPTIONISTMANUAL_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Build-time constants from vite.config.ts's `define` — read them through src/lib/appVersion.ts, not directly. */
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT_AT__: string;
