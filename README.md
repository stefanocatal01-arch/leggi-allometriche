# Leggi di potenza e crescita — Esploratore dati

Sito statico interattivo per esplorare i dati allometrici dei due dataset:

- **Tab 1 — Frequenza cardiaca & lifespan** (`frequenza_cardiaca_lifespan_vs_mass_tabelle.xlsx`): massa, frequenza cardiaca, temperatura, longevità (e variabili specifiche per gruppo). Ogni gruppo corrisponde a una tab del file Excel. È possibile aggregare più gruppi.
- **Tab 2 — Massa & tasso metabolico** (`observations.xlsx`): solo massa (convertita in kg) e tasso metabolico (convertito in W), divisi per tipo di animale (classe).

## Funzionalità
- Scelta variabile per asse X/Y tra tutte le variabili numeriche presenti.
- Aggregazione di più gruppi/tipi di animale nello stesso grafico.
- Scale lineari o logaritmiche (X/Y).
- Curve di fit: lineare, potenza (allometrica), esponenziale, logaritmica, polinomiale (2°/3° grado) e **formula personalizzata** (parametri `a,b,c,d` stimati automaticamente).
- Fit aggregato o un fit per gruppo.
- Grafico interattivo stile Desmos (Plotly): zoom, pan, hover, reset, esportazione PNG.
- Ridimensionamento altezza grafico.

## Uso locale
```bash
python3 -m http.server 8000
# poi apri http://localhost:8000
```

> Nota: aprire `index.html` direttamente da file system può bloccare il caricamento dei JSON; usare un server locale.

## Pubblicazione su GitHub Pages
1. Crea una repo su GitHub e fai push.
2. In **Settings → Pages** seleziona branch `main` e cartella `/ (root)`.

## Struttura
- `index.html` — pagina
- `style.css` — stile
- `app.js` — logica grafici/fit
- `heart.json` — dati estratti dal file frequenza cardiaca
- `obs.json` — dati estratti dal file observations
