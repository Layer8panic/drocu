# Drocu · meta-navigatore web

Percorso, traffico, limiti di velocità e segnalazioni stradali da più fonti in un'unica PWA. Gira tutta nel browser e si pubblica su GitHub Pages.

**Live:** https://layer8panic.github.io/drocu/

## Cosa fa

- Calcola più percorsi (OSRM, più TomTom e OpenRouteService se hai le chiavi), li confronta e indica il **Percorso Unificato Ottimale** bilanciando tempo, traffico e densità di avvisi.
- Unisce gli avvisi di tutte le fonti, fonde i doppioni entro 100 m (Haversine) e scarta quelli dell'altra carreggiata.
- Durante la guida: tachimetro GPS, cartello del limite che lampeggia se lo superi, beep, voce in italiano che cita le fonti ("Tra 400 metri autovelox mobile, segnalato da Coyote e Waze, limite 90"), box Tutor con media reale e velocità massima per rientrare, banner svolta con corsie.
- Simulatore completo e percorso demo che funziona anche offline.
- HUD specchiato per il parabrezza, tema giorno/notte, schermo sempre acceso, installabile come app.

## Fonti: cosa è reale e cosa no

| Fonte | Stato | Cosa porta |
|---|---|---|
| OpenStreetMap (Overpass) | **reale**, senza chiave | limiti `maxspeed`, autovelox mappati, Tutor (`enforcement=average_speed`), T-Red, varchi ALPR, colonnine |
| OSRM | **reale**, senza chiave | percorsi alternativi, manovre, corsie |
| Nominatim | **reale**, senza chiave | ricerca indirizzi |
| TomTom | **reale con chiave**, altrimenti modello | routing con traffico vero, incidenti e code |
| HERE | **reale con chiave**, altrimenti modello | incidenti, lavori, chiusure |
| OpenRouteService | **reale con chiave** | routing alternativo |
| Waze, Google Maps, Apple Mappe, Radarbot, Coyote, Sygic/SCDB, ABRP | **modello** | dati simulati con la forma e la specialità di ciascuna app |

Le app della terza riga non hanno un'API pubblica chiamabile da un sito web, e prendere i loro dati in altro modo viola i loro termini d'uso. Gli adapter "modello" generano in locale dati realistici, marcati come *simulato* nel pannello Sorgenti. Se un giorno ottieni un feed ufficiale (per esempio Waze for Cities), sostituisci il metodo `fetchRouteAlerts` di quella fonte in `src/adapters/modelAdapters.ts`: il resto dell'app non cambia.

## Struttura

```
drocu/
├── .github/workflows/deploy.yml     build + deploy su Pages
├── docs/PROMPT-migliorato.md        il prompt rivisto
├── public/icons/                    icone PWA
├── index.html
├── package.json · vite.config.ts · tailwind.config.js · tsconfig*.json
└── src/
    ├── types/navigation.ts          RoadAlert, NavRoute, TutorSession, impostazioni…
    ├── engine/
    │   ├── geoMath.ts               Haversine, rotta, snap-to-road, griglia spaziale
    │   ├── alertEngine.ts           dedup, proiezione, limiti, Tutor, pianificatore annunci
    │   └── metaRouter.ts            costruzione percorsi, stima limiti, punteggio
    ├── adapters/
    │   ├── types.ts                 interfaccia NavigationDataAdapter
    │   ├── index.ts                 aggregatore: planRoutes, refresh, limiti
    │   ├── overpassAdapter.ts       OSM reale
    │   ├── osrmAdapter.ts · nominatimAdapter.ts
    │   ├── liveKeyAdapters.ts       TomTom, HERE, OpenRouteService
    │   ├── modelAdapters.ts         Waze, Google, Apple, Radarbot, Coyote, SCDB (+ TomTom/HERE senza chiave)
    │   ├── abrpAdapter.ts           stima consumo EV e colonnine
    │   ├── localReportsAdapter.ts   segnalazioni utente
    │   ├── http.ts                  fetch con timeout, cache, pausa su 429
    │   └── sources.ts               registro fonti, etichette, colori
    ├── data/demoRoute.ts            tracciato Firenze → A1 → Barberino
    ├── services/                    voce + beep, wake lock, impostazioni
    ├── hooks/                       useNavigationSession (GPS + simulatore), useSettings
    ├── components/                  mappa, cruscotto, controlli, HUD, pannelli
    └── App.tsx
```

## Sviluppo in locale

Serve Node 20 o superiore.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # crea dist/ con base /drocu/
npm run preview
```

Il GPS del browser funziona solo su `https` o su `localhost`. Per provare dal telefono in rete locale usa `npm run build && npm run preview -- --host` e un tunnel https, oppure il simulatore.

## Pubblicare su GitHub Pages

1. **Crea il repository** `drocu` sul tuo account Layer8panic (pubblico, senza README).
2. **Carica il codice** dalla cartella del progetto:
   ```bash
   git init
   git add .
   git commit -m "Drocu: prima versione"
   git branch -M main
   git remote add origin https://github.com/Layer8panic/drocu.git
   git push -u origin main
   ```
3. **Attiva Pages:** nel repository vai su *Settings → Pages → Build and deployment → Source* e scegli **GitHub Actions**.
4. **Guarda il deploy:** scheda *Actions*, workflow "Deploy Drocu su GitHub Pages". Quando diventa verde l'app è su https://layer8panic.github.io/drocu/.
5. **Facoltativo, lockfile:** dopo il primo `npm install` in locale fai il commit di `package-lock.json`. Il workflow usa `npm ci` quando lo trova e le build diventano riproducibili.

### Chiavi API (tutte facoltative)

Due modi, a scelta:

- **Nel browser:** ⚙ Impostazioni → Chiavi API. Restano solo su quel dispositivo.
- **Nella build:** *Settings → Secrets and variables → Actions → New repository secret* con nome `VITE_TOMTOM_KEY`, `VITE_HERE_KEY` o `VITE_ORS_KEY`, poi rilancia il workflow.

Le variabili `VITE_*` finiscono nel JavaScript pubblico, chiunque può leggerle. Per questo nel pannello del fornitore va sempre impostata la restrizione per referrer:

- TomTom: Developer Portal → la tua app → *Key restrictions* → domini `layer8panic.github.io` e `localhost`.
- HERE: Platform → app → API key → *Trusted domains*.
- OpenRouteService: non ha restrizioni per dominio, usa una chiave dedicata e tieni d'occhio la quota.

Senza chiavi l'app usa OSM/OSRM e i modelli, e il demo funziona comunque.

## Come provarla subito

1. Apri l'app e tocca lo schermo una volta (sblocca voce e beep).
2. **🧪 Percorso demo** → **🎮 Simula**.
3. Nel simulatore alza lo scostamento dal limite per sentire l'allarme, entra nel Tutor a +15 per vedere la media salire, premi **📸 Test avviso** per un mobile a 700 m.
4. Prova **HUD** con il telefono appoggiato sotto il parabrezza, di notte.

## Limiti noti

- I server pubblici di OSRM, Overpass e Nominatim sono gratuiti ma con limiti d'uso: in caso di errore l'app ripiega sulle stime e lo segnala nel pannello Sorgenti.
- I limiti di velocità reali di OSM si caricano per percorsi fino a 150 km. Oltre si usano le stime per tipo di strada (Codice della Strada).
- Su iPhone la voce parte solo dopo un tocco e il Wake Lock richiede iOS 16.4 o successivo.
- Il dislivello per l'EV è stimato: non c'è un servizio altimetrico gratuito affidabile chiamabile dal browser.

## Uso responsabile

Drocu segnala postazioni note o riportate dagli utenti, come fanno le app di navigazione ufficiali. Non è un rilevatore radar (vietati dall'art. 45 del Codice della Strada). Il limite che vale è sempre quello dei cartelli. Imposta il percorso da fermo e lascia le segnalazioni al passeggero.
