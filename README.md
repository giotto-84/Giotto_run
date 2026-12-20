# Giotto Run

Allenatore di corsa personale: web app (PWA) in italiano, installabile su iPhone e Android, gemella di [Giotto PT](https://giotto-84.github.io/Ruolino-/).

**App:** https://giotto-84.github.io/Giotto_run/

## Cosa fa (versione base)

- Questionario iniziale con PAR-Q (blocca e invita al medico in caso di risposte a rischio); import dei dati da un backup di Giotto PT.
- Piano a regole fisse: scala corsa/cammino da 30 secondi a 30 minuti, poi corse facili, lungo, allunghi, ripetute, fartlek e ritmo medio. Obiettivi: iniziare a correre, 5 km, 10 km, migliorare il tempo, forma. Data gara facoltativa.
- Bilancio automatico a fine settimana: avanza, ripete o alleggerisce (fatica e dolori). Scarico + test ogni 4 settimane. Mai due giorni intensi di fila, anche quando sposti una seduta.
- Allenamento guidato: timer, voce in italiano, bip, vibrazione (solo Android), schermo acceso, GPS facoltativo (solo a schermo acceso).
- Registrazione a mano o import GPX (Open GPX Tracker, Strava, Garmin…), sforzo 1–10, dolore, scarpe.
- Esercizi spiegati: riscaldamento, andature, rinforzo, stretching (foto Free Exercise DB, pubblico dominio, o disegni; video tramite ricerca YouTube).
- Progressi: km a settimana, passo, test, peso, km delle scarpe, storico.
- Promemoria tramite file calendario `.ics`; backup/ripristino in JSON; dati solo sul telefono.

## Sviluppo

```bash
npm install
npm run dev        # sviluppo
npm test           # test della logica
npm run build      # build di produzione
```

Prova completa in viewport iPhone (chiaro e scuro) con screenshot:

```bash
npm run build && npx vite preview --port 4173 &
node e2e/flow.mjs   # screenshot in ./screenshots
```

Pubblicazione: il workflow `.github/workflows/deploy.yml` pubblica su GitHub Pages a ogni push su `main` (Settings → Pages → Source: GitHub Actions).

## Voce dell'allenamento audio

Le frasi dell'allenamento audio sono piccoli file in `public/voice/<voce>/` (uno per frase, elenco in `voiceVocabulary()` di `src/logic/audioScript.ts`), generati con `scripts/make-voice.mjs` e le voci italiane di **Piper**. Nel Profilo si sceglie la voce:

| Voce | Modello Piper | Licenza dei dati |
|---|---|---|
| `paola` (predefinita) | `it_IT-paola-medium` | CC0 |
| `serena` | `it_IT-serena-high` | CC BY 4.0 (va citata: crediti nel Profilo) |
| `riccardo` | `it_IT-riccardo-x_low` | M-AILABS, tipo BSD (mantenere la nota di copyright) |

Elenco e crediti in `src/logic/voices.ts`; licenza completa di ogni voce in `public/voice/<voce>/README.txt`. Solo la voce predefinita viene salvata con l'app (`vite.config.ts`); le altre si scaricano quando si scelgono nel Profilo e restano disponibili senza rete. Se una frase non è disponibile si usa la voce predefinita.

Per rigenerare una voce (per esempio dopo aver aggiunto frasi), in un ambiente che può raggiungere `huggingface.co` e `us.aws.cdn.hf.co` (da lì arrivano i file del modello):

```bash
pip install piper-tts
V=it/it_IT/paola/medium/it_IT-paola-medium   # oppure it/it_IT/serena/high/it_IT-serena-high, it/it_IT/riccardo/x_low/it_IT-riccardo-x_low
mkdir -p /tmp/piper/paola && cd /tmp/piper/paola
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/$V.onnx
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/$V.onnx.json
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/$(dirname $V)/MODEL_CARD
cd -
node scripts/make-voice.mjs --voce paola --piper /tmp/piper/paola/it_IT-paola-medium.onnx
```

Ogni modello va in una cartella sua, perché lo script copia nel `README.txt` della voce il `MODEL_CARD` che trova accanto al modello. Per aggiungere una voce: aggiungerla in `src/logic/voices.ts`, controllare la licenza nel suo `MODEL_CARD`, generarla con `--voce <id>`. Poi ascoltare qualche file, provare `e2e/audio.mjs` e pubblicare.
