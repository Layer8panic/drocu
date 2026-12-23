# Drocu

Navigatore italiano che gira nel browser, senza account e senza server propri.

**https://layer8panic.github.io/drocu/**

## Cosa fa

- Calcola più percorsi e sceglie in base a quello che ti interessa: veloce, corto, economico, semplice, sicuro, scorrevole. Tappe intermedie, pedaggi, autostrade e traghetti evitabili.
- Gira attorno alle ZTL quando la destinazione non è dentro, e avvisa se il percorso ne attraversa una.
- Mostra i limiti di velocità registrati in OpenStreetMap. Quando il dato manca, il cartello è tratteggiato: vuol dire che è dedotto dal tipo di strada, e l'allarme non suona.
- Avvisa di autovelox, Tutor, semafori con telecamera, solo nel tuo senso di marcia. Nel Tutor calcola la tua media e a quanto scendere per rientrare.
- Trova il distributore meno caro lungo la strada, con i prezzi comunicati al Ministero.
- Funziona anche senza destinazione: basta muoversi.
- Mappa in 3D: due dita per ruotarla e inclinarla. Lo zoom segue la velocità e si stringe alle svolte.
- Copilota nelle curve (dal menu): "Curva stretta a destra, scendi a 40", con l'anticipo che serve per frenare.
- A piedi: percorsi col tuo passo, scale evitabili, strade illuminate di sera, sentieri e scale sulla mappa, freccia con la bussola verso la meta.
- Auto parcheggiata: capisce da sola dove l'hai lasciata, tiene foto, piano e scadenza della sosta, e ti riporta lì anche in fondo a un piazzale.
- Mappe dal vivo: radar della pioggia e previsione, asfalto, temperatura, vento, nubi dal satellite, allerte, traffico, aerei. Un cursore scorre il tempo e, con un percorso scelto, segna dove sarai a quell'ora.
- Stima come sarà l'asfalto nel punto e nell'ora in cui ci passi (acqua rimasta, gelo, neve, vento di traverso) e dice se conviene partire più tardi.
- Aerei ed elicotteri vicini: modello, quota, compagnia, tratta, proprietario.
- Sei voci registrate (Kokoro-82M, Apache-2.0) più tutte quelle del telefono, tranne Alice: i pezzi fissi stanno nel repo, i nomi di strade e città li incide GitHub (`.github/workflows/italia.yml`).
- Consiglia sempre dove fare il pieno: prezzo, deviazione e tempo insieme. Lo mostra da fermo, scegliendo il percorso e in marcia.
- Punti di interesse sulla mappa, toccabili per andarci.
- Segue il percorso in galleria quando il GPS sparisce, e lo dice.
- Colori dei cartelli veri: verde in autostrada, blu fuori città, bianco in centro.

## Dati: tutti veri

| Cosa | Da dove | Quando |
|---|---|---|
| Autovelox, Tutor, semafori, ZTL, aree di sosta, colonnine | OpenStreetMap | ogni mattina, dentro l'app |
| Prezzi carburanti | MIMIT, open data IODL 2.0 | ogni mattina, dentro l'app |
| Percorsi, manovre, corsie, limiti, salite | Valhalla (FOSSGIS); OSRM di riserva | sul momento |
| Limiti ovunque, vie, 4,6 milioni di civici, paesi | OpenStreetMap, estratto Geofabrik (`scripts/italia.py`) | ogni settimana, dentro l'app |
| Meteo lungo la strada, temperatura dove sei | Open-Meteo; MET Norway di riserva | sul momento |
| Radar; nubi | RainViewer; satellite EUMETSAT | ogni 10-15 minuti |
| Rilievo del terreno | Terrain Tiles (AWS Open Data) | fisso |
| Aerei; tratte e proprietari | FlyItalyADSB (CC BY-SA 4.0); adsbdb | ogni 15 secondi, con una chiave gratuita |
| Altitudine | GPS dell'iPhone; quota del terreno da Valhalla negli altri casi | sul momento |
| Allerte temporali, frane, piene | Protezione Civile, CC-BY 4.0 | due volte al giorno, dentro l'app |
| Traffico, incidenti, lavori | TomTom o HERE | ogni chilometro, con una chiave gratuita |

Le fonti simulate della prima versione (Waze, Google, Coyote, Radarbot…) non ci sono più: quelle app non offrono dati a un sito, e un autovelox inventato è peggio di nessun autovelox. Gli avvisi di esempio esistono solo nella prova da fermo.

## Com'è fatto

```
scripts/build-data.mjs   prepara i dati ogni mattina (GitHub Actions)
src/core/                motore puro: geometria, avvisi, Tutor, limiti, voce, curve
src/data/                fonti: percorsi, traffico, ricerca, meteo, dati dentro l'app
src/nav/                 regia: GPS, sessione, simulatore, audio
src/ui/                  schermate, mappa, stile
src/sw.js                funzionamento senza rete
tests/                   prove automatiche del motore e dei dati
```

Vite, TypeScript, Preact, MapLibre. Nessun'altra dipendenza.

```bash
npm install
npm run dev      # sviluppo
npm test         # prove
npm run data     # scarica i dati veri in public/data
npm run build    # crea dist/
```

Ogni push su `main` prova, scarica i dati e pubblica. Se una fonte non risponde resta la versione già online.

## Link

`https://layer8panic.github.io/drocu/#to=43.7731,11.2558&name=Duomo` apre l'app con il percorso già calcolato. Va bene anche nei Comandi rapidi di iPhone.

## Limiti da sapere

- Su iPhone un'app web si ferma quando blocchi lo schermo o cambi app. Drocu tiene acceso lo schermo mentre guidi.
- Non c'è CarPlay. Dal menu del viaggio puoi passare la destinazione ad Apple Mappe, Google Maps o Waze.
- I server dei percorsi sono gratuiti e condivisi: ogni tanto sono pieni.
- Gli autovelox mobili in tempo reale non esistono in nessuna fonte aperta. Vedi solo quelli che segnali tu.
- Drocu non è un rilevatore di radar. Vale sempre il cartello sulla strada.
