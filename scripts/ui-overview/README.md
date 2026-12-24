# UI-oversigt

`doc/ui-overview/index.html` viser hver rolles sider i logisk rækkefølge. Hver side har et skærmbillede i telefonformat (393 × 790 px) og sin identifikation: adresse, overskrift, kildefil og side-id. Både dokumentet og billederne laves af `generate.mjs`.

Mappen `doc/ui-overview/` er git-ignoreret og ligger kun lokalt. Skærmbillederne viser rigtige navne og e-mails fra staging, så hver især genererer den selv.

## Første gang
1. Installér Playwright. Det gemmes ikke i package.json.
   ```
   npm install --no-save playwright@1.62.1
   npx playwright install chromium
   ```
2. Udfyld `scripts/ui-overview/credentials.local.json` med e-mail og adgangskode for en testkonto pr. rolle (user, receptionist, admin, sysadm).
   - Filen er git-ignoreret. Mønsteret står i `credentials.example.json`.
   - Brug konti på staging med nogle reservationer, køretøjer og brugere, så detaljesiderne kan nås.

## Opdatering
Start først appen lokalt med `npx netlify dev` (port 8888). Kør derefter en af disse:
```
npm run ui-overview                          # alle roller
npm run ui-overview -- --role admin          # kun én rolle; de øvrige beholdes fra sidste kørsel
npm run ui-overview -- --base https://dev.fleetii.dk
npm run ui-overview -- --html-only            # kun dokumentet, ingen nye skærmbilleder
```

## Tilføj eller flyt en side
Ret `pages.mjs`. Hver rolle har sin liste, og rækkefølgen i listen er rækkefølgen i dokumentet.
- Sider der kræver et id, nås ved at klikke på første række i en liste.
- Scriptet trykker aldrig på handlingsknapper, så det ændrer ingen data.
- En side der ikke kan nås, vises som "Ikke taget" med årsagen.
