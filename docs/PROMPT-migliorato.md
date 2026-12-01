# Prompt migliorato (versione usata per generare questo repository)

Rispetto all'originale ho cambiato cinque cose. Il resto è rimasto com'era.

1. **Fonti oneste.** Waze, Google Maps, Apple Mappe, Radarbot, Coyote, Sygic/SCDB e ABRP non hanno API pubbliche chiamabili da un browser, e lo scraping viola i loro termini d'uso. Il prompt ora chiede adapter "modello" (stessa forma dei dati, generati in locale ed etichettati come simulati) e collegamenti reali solo dove esistono: Overpass/OSM, OSRM, Nominatim senza chiave, TomTom, HERE e OpenRouteService con chiave gratuita.
2. **Uso corretto dei servizi gratuiti.** Overpass interrogato lungo il percorso (`around` su polilinea) e non su un riquadro enorme, più endpoint di riserva, cache, pausa automatica dopo un 429. Nominatim senza autocompletamento a ogni tasto (policy: 1 richiesta al secondo).
3. **Comportamenti definiti in modo verificabile.** Ogni soglia di preavviso si annuncia una volta sola, senza recuperare a raffica quelle già superate. Il ricalcolo parte dopo 3 fix consecutivi fuori soglia e solo con precisione GPS sufficiente. Il Tutor usa la distanza lungo il tracciato e l'orologio del simulatore.
4. **Demo esplicito.** Il tracciato demo si attiva solo dal suo pulsante e non scatta per coincidenza di coordinate. Se il routing non risponde, la linea d'aria di riserva non eredita gli eventi del demo.
5. **Sicurezza e legalità.** L'app non è un rilevatore radar (vietato dall'art. 45 del Codice della Strada). Segnala solo postazioni note o riportate dagli utenti, come fanno le app ufficiali. Il limite che vale è quello dei cartelli. Le interazioni lunghe vanno fatte da fermi o dal passeggero.

---

## Prompt

Agisci come Principal Frontend Architect, ingegnere GIS e sviluppatore PWA. Genera il codice completo di una web app statica per il repository `Layer8panic/drocu`, servita da GitHub Pages su `https://layer8panic.github.io/drocu/`.

**Obiettivo.** Meta-navigatore mobile-first che unisce in un'unica interfaccia percorso, traffico, limiti di velocità e segnalazioni stradali (autovelox fissi, Tutor, mobili, pattuglie, T-Red, varchi ZTL, incidenti, pericoli, lavori, code) provenienti da più fonti.

**Vincoli GitHub Pages**
- 100% client-side. React + TypeScript + Vite + Tailwind + MapLibre GL.
- `base: '/drocu/'` in build e `'/'` in sviluppo. Navigazione a stati (nessun router), quindi nessun 404 al ricaricamento.
- Workflow `.github/workflows/deploy.yml` con `actions/upload-pages-artifact` e `actions/deploy-pages`, secrets `VITE_*` opzionali.
- Le chiavi `VITE_*` sono pubbliche nel bundle: documentare la restrizione per referrer (`https://layer8panic.github.io/*`, `http://localhost:*`). Le chiavi inserite dall'utente restano in localStorage.
- L'app deve funzionare al 100% senza chiavi e senza rete grazie al demo.

**Fonti (Adapter Pattern, interfaccia `NavigationDataAdapter`)**
- Reali senza chiave: Overpass/OSM (limiti `maxspeed` con valori impliciti `IT:*`, `highway=speed_camera`, relazioni `type=enforcement` incluse `average_speed` per i Tutor, ALPR per ZTL, colonnine), OSRM con alternative e corsie, Nominatim.
- Reali con chiave gratuita: TomTom (routing con traffico + incidenti), HERE (incidenti), OpenRouteService (routing).
- Modello, etichettate come simulate: Waze, Google, Apple, Radarbot, Coyote, SCDB, ABRP, e TomTom/HERE senza chiave. Generano dati da un'unica "verità" lungo il percorso, ognuna con le proprie probabilità di vedere ciascun evento, rumore di posizione e confidenza. Così la deduplicazione lavora su dati realistici. Sostituire un modello con un feed reale non deve toccare il resto.
- Segnalazioni utente in localStorage con scadenza (2 h mobili e pattuglie, 1 h pericoli e incidenti), esportazione e importazione JSON validata.
- Ogni fonte va gestita con timeout, cache, fallback su CORS o 429, e stato visibile in UI (ok, simulato, errore con motivo).

**Motore**
- `RoadAlert` normalizzato: `id, category, coordinates, headingDeg, speedLimitKmh {car, truck, moto}, sources[], confidenceScore, updatedAt, expiresAt, tutorSectionId, confirmations`.
- Deduplicazione con Haversine (raggio default 100 m), solo tra categorie compatibili, mai tra direzioni distanti oltre 120°. Confidenza combinata, limite più prudente in caso di disaccordo.
- Proiezione sul percorso: corridoio di 45 m, scarto degli avvisi della carreggiata opposta.
- Tutor: accoppia inizio e fine, calcola media effettiva lungo il tracciato e la velocità massima da tenere per chiudere entro il limite.
- Meta-routing: alternative da tutti i motori, eliminazione dei doppioni, punteggio = durata + ritardo traffico + penalità pesata per avvisi (ZTL e incidenti pesano di più). Il migliore è il "Percorso Unificato Ottimale".
- Snap-to-road con finestra attorno all'ultimo segmento noto. Ricalcolo dopo 3 fix oltre la soglia (default 45 m), al massimo uno ogni 15 s.

**Servizi**
- GPS reale (`watchPosition`, alta precisione) con permesso negato, timeout e perdita segnale gestiti. Velocità e direzione calcolate se il dispositivo non le fornisce.
- Simulatore sul percorso o sul demo Firenze → A1 → Barberino (urbano con ZTL e T-Red, viale con fisso, fisso sulla carreggiata opposta che non deve suonare, Tutor autostradale, cantiere con mobile Waze + Coyote, coda). Play/pausa, 1×/2×/5×, "segui i limiti" con scostamento regolabile, velocità manuale, avviso di test 700 m avanti.
- Voce italiana con soglie configurabili (800/400/150 m) che cita le fonti, coda con priorità, cooldown e interruzione per avvisi urgenti. Beep Web Audio per il superamento del limite con tolleranza. Sblocco audio al primo tocco, Mute grande.
- Wake Lock con riacquisizione su `visibilitychange`. PWA installabile con cache di asset e tile.

**Interfaccia**
- Alto contrasto, Giorno/Notte/Auto, pulsanti da almeno 52 px, layout verticale e orizzontale.
- Tachimetro + cartello limite (rosso pulsante se superato), box Tutor, banner svolta con corsie, card avviso con badge delle fonti, barra inferiore con ETA, profilo veicolo, simulatore, HUD, Mute e "+" per segnalare in due tocchi.
- HUD su nero puro con ribaltamento orizzontale attivabile.
- Pannello Impostazioni e Sorgenti con stato di ogni fonte, chiavi API, sliders per deduplicazione, preavvisi, tolleranza, soglia fuori percorso e parametri EV.

**Consegna**
Struttura completa, `package.json`, `vite.config.ts`, `deploy.yml`, tutto il codice sorgente, README con i passi di pubblicazione e i limiti noti.
