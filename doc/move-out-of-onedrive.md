# Moving the repo out of OneDrive

Code review 2026-12-27, L21. The working copy lives in a OneDrive-synced folder
("OneDrive - MH3 ApS\Shared folders\…"). This has already caused trouble, and it
sends secrets and personal data to the cloud.

## Why move

- **Sync artefacts break tools.** `netlify dev` has crashed on ENOENT/EPERM
  errors for `desktop.ini` files and for files OneDrive was syncing. Tracked files
  have also disappeared from disk in the middle of a session.
- **Secrets are synced.** `.env` (Supabase service-role key, 2hire credentials,
  SMTP password) and `scripts/ui-overview/credentials.local.json` are uploaded to
  OneDrive and shared with everyone who has access to the shared folder.
  `.gitignore` keeps them out of git, but not out of OneDrive.
- **Personal data is synced.** The UI-overview screenshots (`doc/ui-overview/`,
  git-ignored) show real staging data, which is a copy of production
  (names, e-mails, phone numbers, positions).
- **No real benefit.** GitHub is the shared copy of the code. OneDrive only adds
  a second, uncontrolled one.

## How to move

1. Commit or stash all work, and push the branches you want to keep
   (`git status` should be clean).
2. Stop `netlify dev`, Vite and VS Code for this folder.
3. Clone into a folder that OneDrive doesn't sync, for example
   `C:\dev\fleetii-webapp`:
   `git clone https://github.com/<org>/<repo>.git C:\dev\fleetii-webapp`
4. Copy over the local-only files that git doesn't carry. Copy the files
   themselves; don't paste their contents anywhere:
   - `.env`
   - `scripts/ui-overview/credentials.local.json` (if used)
   - `.netlify/state.json` (or run `netlify link` again in the new folder)
5. In the new folder, run `npm ci`, then `npm run build` and `npx vitest run`
   to check everything works.
6. Open the new folder in VS Code. Claude Code keeps its project memory per
   folder path, so copy the memory folder from
   `%USERPROFILE%\.claude\projects\<old path>\memory\` to the folder for the
   new path (it is created the first time Claude Code runs there).
7. Delete the old folder from OneDrive once the new one works, including
   OneDrive's recycle bin and version history for `.env`.
8. Because `.env` has been in the cloud, consider rotating the secrets it holds:
   the Supabase service-role key, the 2hire client secret and the SMTP password.
   Netlify's environment variables must be updated to match, followed by a
   redeploy.

## Keep in OneDrive

Documents that are not code (contracts, manuals as PDF, the logo source files)
can stay in OneDrive.
