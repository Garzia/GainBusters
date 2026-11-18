# AGENTS.md — Guida Autorevole per Assistenti AI su GainBusters ("Cacciatore di Rendita")

Questo documento raccoglie tutta la conoscenza architetturale, le regole contabili, i flussi di persistenza, gli invarianti matematici e le convenzioni UI/UX di **GainBusters**. Ogni modifica al codice deve rispettare rigorosamente quanto documentato qui sotto per evitare regressioni sulle funzionalità già costruite e testate.

---

## 1. Identità del Progetto, Stack & Comandi

- **Applicazione**: **GainBusters** ("Cacciatore di Rendita") — piattaforma privacy-first per il tracciamento di portafogli multi-valuta, lotti FIFO/LIFO, trasferimenti multi-hop, asset senza ticker (conti deposito, liquidità, crowdfunding, immobili, ecc.), dividendi, costi extra, inflazione reale e simulazione PAC/FIRE.
- **Stack Tecnologico**:
  - **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, `motion`.
  - **Backend / Proxy / Persistenza locale**: Express (`server.ts`, porta `3000`) con `vite.middlewares` montato in dev. **Non** montare Express dentro `vite.config.ts`.
  - **Serverless (Vercel)**: `api/index.ts` (`@vercel/node`) configurato tramite `vercel.json`.
  - **Container**: `Dockerfile` (Node 20 Alpine, `STORAGE_MODE=local`, volume `./data:/app/data`) e `docker-compose.yml`.
- **Comandi NPM (`package.json`)**:
  - `npm run dev` — Avvia `tsx server.ts` (Express + Vite HMR disabilitato in AI Studio, porta 3000).
  - `npm run build` — Esegue `vite build`, compila il server locale via `esbuild` in `dist/server.cjs` e l'handler Vercel in `api/dist/index.js`.
  - `npm run start` — Avvia il bundle di produzione `node dist/server.cjs`.
  - `npm run lint` — Controllo tipi TypeScript (`tsc --noEmit`).
  - `npm run test` — Esegue sequenzialmente con `tsx` le suite in `src/tests/` (`finance.test.ts`, `importer.test.ts`, `langSchwarzAndQuoteSource.test.ts`, `nonTickerProjectsAndTimeframe.test.ts`, `quotesInspectorAndManualEditor.test.ts`). Esistono inoltre suite basate su `node:test` in `tests/finance.test.ts` e `tests/persistence.test.ts`.
- **PWA**: `public/manifest.json` + `public/sw.js` registrati in `index.html` (solo su HTTPS / contesti sicuri).
- **Internazionalizzazione (i18n) & RTL**:
  - 6 lingue in `src/locales/`: `en`, `it`, `es`, `fr`, `zh`, `ar`.
  - Rilevamento automatico da `navigator.language` con override salvato in `localStorage` (`gainbusters_lang_preference`).
  - Supporto RTL automatico in `App.tsx` (`dir={lang === 'ar' ? 'rtl' : 'ltr'}`).
  - Formattazione date dipendente dalla lingua (`formatDateString` in `src/utils/formatters.ts`): `zh` → `YYYY/MM/DD`, `en` → `MM/DD/YYYY`, altre lingue (`it`, `es`, `fr`, `ar`) → `DD/MM/YYYY`.
- **Sistema Temi (`src/index.css` & `App.tsx`)**:
  - Modalità supportate: `dark` (default), `light`, `system`.
  - Il tema chiaro funziona tramite override CSS sotto `html:not(.dark)` che rimappa le variabili `--color-slate-*`, i contrasti emerald/rose, i testi dei pulsanti solidi e gli input.
  - **Regola anti-regressione**: Quando si aggiungono nuove classi Tailwind con colori scuri arbitrari o accenti emerald/rose, verificare sempre la resa e il contrasto sotto `html:not(.dark)`.

---

## 2. Mappa Architetturale del Repository

- **Backend & Config**:
  - `server.ts` — Server Express unificato (dev/Docker/local): `/api/config`, `/api/auth/*`, `/api/db`, `/api/yahoo/:symbol`, `/api/crypto/:pair`, `/api/ls/search`, `/api/ls/chart`.
  - `api/index.ts` & `vercel.json` — Endpoint serverless Vercel (proxy API mercati e `/api/config` in modalità `browser`).
  - `vite.config.ts` — Configurazione Vite (plugin React, Tailwind v4, proxy dev verso Express/API).
- **Stato, Tipi & Persistenza**:
  - `src/types.ts` — Tutte le interfacce di dominio (`DBState`, `Account`, `Portfolio`, `Transaction`, `TransactionType`, `Transfer`, `OtherCost`, `InflationIndex`, `InstrumentGroup`, `TickerConfig`, `NonTickerProject`, `NonTickerMovement`, `NonTickerMovementType`, `AppSettings`, ecc.).
  - `src/services/storageService.ts` — Motore di persistenza dual-mode (`local` / `browser`), coda di scrittura serializzata (`saveDatabaseState`, `flushPendingSaves`), gestione lock/unlock/cambio password e cache cleanup (`purgeStorageCache`).
  - `src/utils/crypto.ts` — Cifratura client-side zero-knowledge AES-GCM-256 + PBKDF2 (100.000 iterazioni SHA-256) e codifica Base64 a chunk (anti stack-overflow su payload >65 KB).
  - `src/utils/indexedDB.ts` — Wrapper IndexedDB `gainbusters_store` (v2) per handle file File System Access API (`handles`) e snapshot cifrati (`snapshots/active_state`).
- **Motori Finanziari & Utilità**:
  - `src/utils/finance.ts` — Motore contabile FIFO/LIFO, Regola 9 (`totalCapitalInvested` vs `openLotsCostBasis`), trasferimenti bilaterali e multi-hop, regola non-spreading commissioni, dividendi, altri costi, TWRR, MWRR (bisezione + fallback Modified Dietz), volatilità annualizzata, Max Drawdown.
  - `src/utils/nonTickerFinance.ts` — Motore analitico per attività senza ticker, cost movements vs `STAMP_DUTY_PORTFOLIO`, toggle `includeCommissions`, tracking quote (`units`), filtro e deduplicazione multi-progetto, calcolo timeframe (`CURRENT_MONTH`, `PREVIOUS_MONTH`, ecc.).
  - `src/utils/syncPrices.ts` — Orchestratore sincronizzazione prezzi (Yahoo, Binance crypto, Lang & Schwarz ISIN, pulizia cloni weekend, gestione valute base/display).
  - `src/utils/formatters.ts` — Formattazione numeri, valute, `formatDateString`, `formatQuantityParts` (fino a 8 decimali) e `formatFullQuantity`.
  - `src/utils.ts` — Helper generici e costanti condivise.
- **Sistema Importer Modulare (`src/importers/`)**:
  - `src/importers/types.ts` — Contratti `NonTickerImporter`, `ImportPreviewResult`, `ParsedImportMovement`.
  - `src/importers/registry.ts` & `src/importers/index.ts` — `ImporterRegistry` auto-rilevamento formato file.
  - `src/importers/csvHelper.ts` — Parser CSV robusto (delimitatori, quote, normalizzazione numerica EU/US).
  - `src/importers/tradeRepublic/TradeRepublicCsvImporter.ts` — Importer specifico per estratti conto Trade Republic (deduplicazione UUID/`transaction_id`, interessi, ottimizzazione fiscale, buy/sell).
- **UI Principale & Componenti (`src/`)**:
  - `src/App.tsx` — Shell applicativa, lock screen, stato globale `db`, engine timeline `getTimelineBalances`, engine FX `getExchangeRate`/`convertValue`, filtri `dashFilter`, ribilanciamento, backup/restore Overwrite & Merge, safety-net debounced 300ms.
  - `src/components/InteractiveChart.tsx` — Grafico portafoglio interattivo con serie reale/nominale, inflazione, benchmark ticker o portafoglio, tooltip multi-valore.
  - `src/components/PositionsTable.tsx` — Tabella posizioni aperte/chiuse e vista aggregata multi-borsa.
  - `src/components/TransactionModal.tsx` & `TransferModal.tsx` & `TransfersTable.tsx` — Creazione/modifica transazioni e trasferimenti con logica lotto/commissione e collegamento bilaterale.
  - `src/components/InstrumentGroupsModal.tsx` — Configurazione gruppi multi-borsa e aggregazione automatica per prefisso ticker.
  - `src/components/QuotesHistoryViewer.tsx` — Ispettore storico quotazioni per ticker, export CSV, editor inline (add/edit/delete) con guardrail anomalie `>=30%` / `>=50%`.
  - `src/components/DividendsPage.tsx`, `OtherCostsPage.tsx`, `InflationPage.tsx` — Pagine dedicate a dividendi, bolli/costi extra e indici di inflazione (NIC, FOI, IPCA, custom).
  - `src/components/NonTickerAssetsPage.tsx`, `NonTickerAnalyticsTable.tsx`, `NonTickerImportModal.tsx` — Gestione completa conti/asset senza ticker, `NonTickerEvolutionChart`, progetti, tipologie custom e importazione guidata.
  - `src/components/ToolsPage.tsx` & `MissionPage.tsx` — Simulatore PAC + FIRE/SWR, calcolatore CAGR, pagina Missione/Manifesto.
  - `src/components/ModalPortal.tsx`, `QuantityDisplay.tsx`, `TickerInput.tsx` — Portal body con scroll-lock ref-counted, visualizzazione quantità ad alta precisione, input ticker con autocomplete.

---

## 3. Persistenza Dual-Mode, Sicurezza & Write Queue

### Modalità di Storage (`/api/config` → `STORAGE_MODE`)
1. **`'local'` (Default Node/Docker, `STORAGE_MODE=local`)**:
   - Salvataggio su disco in `./data/db.json` mediante scrittura atomica (scrittura su file `.tmp` seguita da `rename`).
   - Autenticazione via hash SHA-256 della password e token sessione firmato HMAC-SHA256 (`SESSION_SECRET`), inviato tramite `Authorization: Bearer` / `x-auth-token` e persistito in `sessionStorage` (`gainbusters_local_token`).
   - **Sicurezza**: `GET /api/db` non deve **mai** restituire `passwordHash` al client.
   - **Protezione dati in `POST /api/db`**: il server preserva sempre `passwordHash` e `passwordSet` esistenti lato server e normalizza ogni array/oggetto (`nonTickerProjects`, `tickerConfigs`, `instrumentGroups`, `otherCosts`, `transfers`, `accounts`, `portfolios`, `transactions`, `inflationIndices`, `nonTickerAccounts`, `nonTickerMovements`, `nonTickerMovementTypes`, `priceCache`, `settings`, ecc.) in modo che payload parziali o cicli di logout/login non cancellino mai collezioni esistenti.
2. **`'browser'` (Default su Vercel, rilevato via env `VERCEL` / `VERCEL_ENV`)**:
   - Architettura **zero-knowledge** lato client: cifratura AES-GCM-256 con derivazione chiave PBKDF2 (`100_000` iterazioni, SHA-256).
   - **Chunked Base64 (`src/utils/crypto.ts`)**: la conversione `ArrayBuffer` ↔ Base64 usa elaborazione a blocchi (chunk) per evitare `Maximum call stack size exceeded` su database >65 KB (verificato in `tests/persistence.test.ts`). Non sostituire mai con `String.fromCharCode(...bytes)`.
   - Supporta salvataggio su file locale reale tramite File System Access API (`showSaveFilePicker` / `showOpenFilePicker`), memorizzando il `FileSystemFileHandle` in IndexedDB (`gainbusters_store` v2, object store `handles`). Tenere conto dei vincoli in iframe dove la File System Access API può essere bloccata.
   - Specchia **sempre** lo snapshot cifrato anche in IndexedDB (`snapshots/active_state`) e `localStorage` (`gainbusters_db_encrypted`).
   - Al cambio vault / sblocco / reset, chiamare sempre `storageService.purgeStorageCache()` prima di caricare il nuovo stato per evitare contaminazioni tra sessioni/file.

### Coda di Scrittura Serializzata & Safety Net
- `storageService.saveDatabaseState` serializza qualsiasi raffica di salvataggi concorrenti tramite `latestStateToSave` + `processSaveQueue` (con fino a 3 tentativi su `/api/db`).
- **Regola critica**: Prima di operazioni distruttive o cambi di contesto (logout, fine sync prezzi, import backup, chiusura/cambio vault), chiamare sempre `await storageService.flushPendingSaves()` per attendere lo svuotamento completo della coda.
- In `App.tsx`, un `useEffect` funge da **safety-net** con debounce di **300ms** controllato da `isInitialHydrationRef` (evita riscritture al boot prima del caricamento iniziale) e `lastPersistedDbJsonRef` (evita salvataggi ridondanti a parità di JSON).

---

## 4. Invarianti Contabili Portafogli & Lotti (Regole Anti-Regressione)

### Regola 9 (Separazione Sacra — MAI violare)
- `netContributedCapital` = `grossBuys - grossSells` (+/- l'impatto netto dei trasferimenti esterni calcolato tramite `getTransferEffectiveCapital`; i trasferimenti interni tra portafogli entrambi inclusi in `activePortIds` si compensano esattamente a `0`).
- `totalCapitalInvested` = `activeLotCapital === 0 ? 0 : netContributedCapital`.
  - **Invariante fondamentale**: Se tutte le posizioni nel perimetro attivo sono state vendute o trasferite fuori (es. da Binance a Ledger), `totalCapitalInvested` del portafoglio sorgente **DEVE essere esattamente `0.00`** — mai un residuo di plusvalenza/minusvalenza realizzata!
- `openLotsCostBasis` (alias `activeLotCapital`) = somma di `remainingQty * buyPrice` (convertiti al tasso FX della data di acquisto originale) sui soli lotti attualmente aperti.
- **DIVIETO ASSOLUTO**: Non confondere, sostituire o mescolare mai `totalCapitalInvested` con `openLotsCostBasis`. Sono metriche distinte con significati finanziari diversi.

### Immutabilità & Deplezione Lotti (FIFO / LIFO)
- I record originali `Transaction` (`qty`, `price`, `date`) non vengono **mai** mutati da vendite o trasferimenti successivi; solo i `PortfolioLot.remainingQty` simulati vengono decrementati.
- I trasferimenti (`executeTransferTransactionPair` in `src/utils/finance.ts`) supportano selezione lotti `FIFO` e `LIFO`, generando sempre una coppia collegata `TRANSFER_OUT` + `TRANSFER_IN` legata dai riferimenti:
  - `transferId`, `transferOutTransactionId`, `transferInTransactionId`, `parentTransactionId`.
  - Preservano `originalBuyPrice` e `originalBuyDate` attraverso catene multi-hop (A → B → C), mantenendo il prezzo medio di carico fiscale/storico originale.

### Regola di Non-Spreading delle Commissioni sui Trasferimenti
- **Modalità `ASSET`** (commissione trattenuta in unità di asset/crypto): la commissione viene dedotta **sequenzialmente lotto-per-lotto** (`lotQtyReceived = lotQtySent - feeFromThisLot`), **mai** spalmata proporzionalmente su tutti i lotti, e non deve **mai** creare false transazioni `BUY` né gonfiare il prezzo unitario di carico (`originalBuyPrice`).
- **Modalità `EXTERNAL`** (commissione pagata in valuta fiat esterna): l'intera commissione viene allegata **una sola volta** al primo chunk (`i === 0`) e impostata rigorosamente a `0` su tutti i chunk successivi generati dal trasferimento di più lotti.

### Cancellazione a Cascata Bilaterale & Highlight UI
- Eliminare una qualsiasi transazione `TRANSFER_IN` o `TRANSFER_OUT` (oppure l'entità `Transfer` corrispondente) tramite `deleteTransactionMutation` / `deleteTransferMutation` deve eliminare **atomicamente** entrambe le transazioni gemelle e il record `Transfer` associato.
- `handleViewConnectedClick` deve azzerare eventuali filtri che nasconderebbero la controparte e scorrere/evidenziare entrambe le righe/card collegate per 6 secondi (`tx-row-*` / `tx-card-*`).

### Dividendi & Altri Costi (`otherCosts`)
- **`TransactionType.DIVIDEND`**:
  - Se `qty <= 0`, normalizzare a `qty = 1`.
  - Il campo `commission` rappresenta la **ritenuta fiscale / imposta trattenuta** (`netto = lordo - commission`).
  - I dividendi sono **esclusi** dalla logica di creazione/deplezione lotti BUY/SELL, ma inclusi in `calculateTransactionTableTotals` e in `DividendsPage`.
- **`otherCosts`** (`bollo`, `custody`, `tax`, `other`):
  - Quando `includeCommissions === true`, vengono sottratti dal valore rettificato del portafoglio (`finalDayValue`) e iniettati come flussi di cassa negativi nel calcolo del `MWRR`.

### Precisione Numerica & Visualizzazione
- Tutta l'aritmetica interna su quantità e lotti usa IEEE-754 ripulito con `cleanFloatNoise` (soglia di snap `1e-10`) per eliminare residui tipo `1e-15` o `0.999999999999`.
- In UI, le quantità devono essere rese con `<QuantityDisplay>` (`formatQuantityParts(..., 8)` fino a 8 decimali visibili + tooltip al passaggio del mouse con `formatFullQuantity` a precisione integrale).

### Metriche di Performance (`calculatePortfolioPerformance`)
- **TWRR**: concatenazione geometrica giornaliera dei rendimenti rettificando i flussi di cassa (`cashflow`) di ingresso/uscita.
- **MWRR / IRR**: solutore a bisezione (`low = -0.99`, `high = 2.5..6.0`) sui flussi datati, con fallback automatico a **Modified Dietz** o rendimento semplice nei casi degeneri.
- **Volatilità Annualizzata**: `stdDev(rendimentiGiornalieri) * Math.sqrt(252) * 100`.
- **Max Drawdown**: massimo calo percentuale picco-valle lungo la serie TWRR/valore.

---

## 5. Motore Quotazioni, Valute (FX) & Strumenti Multi-Borsa

### Sorgenti Prezzi (`src/utils/syncPrices.ts`)
1. **Yahoo Finance (`/api/yahoo/:symbol`)**:
   - Proxy server-side (`server.ts`, `api/index.ts`, `vite.config.ts`, `vercel.json`).
   - Su ticker alfanumerici privi di suffisso borsa (`.MI`, `.DE`, `.PA`, ecc.), tenta automaticamente il fallback con `.MI` e `.DE`.
   - Usa `meta.regularMarketPrice` come fallback per la candela odierna se l'ultimo bucket storico non è ancora chiuso.
2. **Criptovalute (`CRYPTO_LIST` + `isCryptoTicker`)**:
   - Usa Binance (`/api/crypto/:pair`), convertendo `USDT` → `EUR` con fattore `* 0.92` quando necessario.
   - Popola automaticamente gli alias diretti/inversi/fiat in `priceCache` (`BTC-EUR`, `BTCEUR=X`, `EURBTC=X`, ecc.) per garantire risoluzioni FX e valutazioni coerenti.
3. **Lang & Schwarz (`tickerConfigs[sym].source === 'ls'`)**:
   - Richiede un **ISIN valido di 12 caratteri**.
   - Risolve `instrumentId` una sola volta tramite `/api/ls/search` e lo salva in cache dentro `tickerConfigs[sym].instrumentId`.
   - Recupera lo storico in **una singola chiamata** `/api/ls/chart` rigorosamente delimitata all'intervallo `[oldestDateStr, todayStr]`.
   - Eventuali prezzi intraday (`meta.regularMarketPrice`) vengono salvati **solo** se la data del campione coincide con `todayStr`.

### Rimozione Cloni Weekend & Walkback Sessioni
- Durante `syncPricesLocally`, tutte le voci di `priceCache` dei ticker **non-crypto** che cadono di **Sabato o Domenica** vengono eliminate (le borse chiuse non devono generare candele weekend copiate).
- In `getDailyPricePairForSymbol`, la ricerca della coppia `[prezzoOggi, prezzoIeri]` salta i giorni di weekend e può risalire fino a **5 sessioni precedenti** se il prezzo odierno è un clone identico del giorno precedente.

### Ispettore Storico Quotazioni (`QuotesHistoryViewer.tsx`)
- Filtri temporali supportati: `ALL`, `30D`, `90D`, `THIS_YEAR`, `PREV_YEAR`.
- Supporta export CSV dello storico e modifica/aggiunta/eliminazione **inline** delle singole date in `priceCache[symbol][date]`.
- **Guardrail anti-errore di battitura**:
  - Avviso visivo per variazioni giornaliere `>= 30%`.
  - Conferma obbligatoria di plausibilità prima di salvare variazioni `>= 50%`.

### Aggregazione Multi-Borsa (`InstrumentGroupsModal.tsx` & `buildAggregatedPositions`)
- Rilevamento automatico di ticker con prefisso comune scambiati su piazze diverse (es. stesso ETF su Milano e Xetra).
- Aggrega quantità totali, PMC ponderato, pesi e P&L sotto un singolo `InstrumentGroup`.
- Supporta filtro dashboard dedicato (`dashFilter.type === 'GROUP'`) e persiste lo stato di attivazione vista aggregata in `db.settings.aggregateInstrumentsView`.

### Motore Cambio Valute (FX in `App.tsx`: `getExchangeRate` & `convertValue`)
- Controlla in ordine fino a **10 formati di coppia** (`FROMTO=X`, `TOFROM=X` invertito, `FROM-TO`, `FROM/TO`, `FROMTO`, alias crypto diretti, ecc.).
- Se manca il tasso esatto alla data target, esegue lookup sulla data storica precedente più vicina (`<= dStr`).
- Se non trova una coppia diretta, **triangola attraverso `EUR`**.
- Come ultima risorsa in assenza totale di cache, ricorre ai rapporti di fallback hardcoded, altrimenti `1.0`.
- Le valute base/display configurate vengono sincronizzate dinamicamente tramite `${cur}EUR=X` / `EUR${cur}=X` e relative coppie incrociate verso `defaultCurrency`.

---

## 6. Dashboard, Grafico Interattivo, Inflazione & Ribilanciamento

### Perimetri Dashboard (`dashFilter`)
- **`ALL`**: aggrega esclusivamente account e portafogli con `account.includeInDashboard && portfolio.includeInDashboard`.
- **`ACCOUNT` / `PORTFOLIO` / `TICKER` / `GROUP`**: includono **tutti** i portafogli pertinenti all'entità selezionata, **indipendentemente** dal flag `includeInDashboard` (per permettere di ispezionare anche portafogli esclusi dalla vista globale).

### Timeline Giornaliera (`getTimelineBalances`) & Grafico (`InteractiveChart.tsx`)
- Avanzamento rigorosamente giornaliero in **UTC** (`new Date(dStr + 'T00:00:00Z')`) dalla data della transazione più vecchia fino a oggi, evitando slittamenti da ora legale (DST) o fuso orario locale.
- **Inflazione (`InflationPage.tsx` & timeline)**:
  - Indici di sistema predefiniti (`NIC`, `FOI`, `IPCA`) più indici custom creati dall'utente.
  - Precedenza tassi mensili (`indexValues.find(y, m)`): i tassi MoM espliciti hanno sempre priorità.
  - I mesi non compilati valgono `0%` **a meno che** l'intero indice non abbia **zero** voci mensili: solo in quel caso il tasso annuale di fallback viene convertito in pro-rata mensile composto `(1 + r)^(1/12) - 1`.
  - Capitalizzazione progressiva cronologica in `runningInflationMultiplier`; il valore reale al netto dell'inflazione è `realValueAdjusted = finalDayValue / runningInflationMultiplier`.
- **Benchmark**:
  - `NONE`: nessun benchmark.
  - `TICKER`: sincronizzazione automatica con debounce di **800ms**.
  - `PORTFOLIO` (qualsiasi ID portafoglio): calcolo simulato NAV TWRR base `100` valutando le posizioni del portafoglio benchmark giorno per giorno (`prevBenchHoldings` al prezzo odierno vs prezzo di ieri).

### Ribilanciamento (`assetAllocation`)
- Legge i pesi target da `db.settings.targetWeights` (con fallback alle vecchie chiavi `localStorage` per retrocompatibilità) sia per singoli ticker sia per ID/simboli di `InstrumentGroup`.
- Stato scostamento con banda di tolleranza **±3%**:
  - `diff > 3%` → **Vendi** (`Sell`).
  - `diff < -3%` → **Compra** (`Buy`).
  - `|diff| <= 3%` → **In Target**.

---

## 7. Modulo Attività Senza Ticker, Progetti & Architettura Importer

### Contabilità Attività Senza Ticker (`src/utils/nonTickerFinance.ts`)
- **`isAccountCostMovement(type)`**: riconosce `STAMP_DUTY_CASH`, `FEE`, `CUSTODY_FEE`, `SUBSCRIPTION_FEE`.
  - Questi movimenti riducono `runningBalance` e si sommano in `totalCommissions`.
  - Il toggle `includeCommissions` sposta `netGain` esattamente del delta delle commissioni senza mai generare doppi conteggi e mantiene coerenti i flussi passati a `MWRR`.
- **`STAMP_DUTY_PORTFOLIO`** (es. bollo dossier titoli addebitato su conto liquidità collegato): è trattato come **normale flusso in uscita** (`cash outflow`), **non** come costo del conto liquidità, così da non falsare il rendimento o il totale commissioni della liquidità stessa.
- **Quote & Valutazioni (`units` / `unitPrice` / `fee`)**: supporto opzionale a movimenti basati su quote per asset di tipo `CAPITAL`, `VALUATION` (aggiornamento manuale di valore di mercato senza cashflow reale), `RETURN`.
- **Tipologie Movimento Custom (`nonTickerMovementTypes`)**: unite a `DEFAULT_NON_TICKER_MOVEMENT_TYPES`. È **vietato** eliminare una tipologia custom se esiste almeno un movimento storico che la referenzia.

### Progetti Many-to-Many (`nonTickerProjects` & `movement.projectIds`)
- Un movimento può appartenere a zero, uno o più progetti.
- **Regola di deduplicazione multi-progetto**: nei riepiloghi KPI filtrati per più progetti selezionati contemporaneamente, ogni movimento che matcha `>= 1` progetto selezionato deve essere conteggiato **una sola volta** (mai moltiplicato per il numero di progetti in intersezione).
- **Archiviazione vs Eliminazione**: archiviare un progetto conserva i tag storici sui movimenti; eliminare un progetto rimuove l'ID dai soli array `movement.projectIds` senza mai eliminare i movimenti sottostanti.

### Timeframe & Grafico (`NonTickerAssetsPage.tsx`)
- Timeframe supportati: `CURRENT_MONTH` (dal 1° del mese corrente a oggi), `PREVIOUS_MONTH` (dal 1° all'ultimo giorno del mese precedente via `new Date(y, m, 0)` gestendo automaticamente anni bisestili e passaggio Gennaio → Dicembre), `1M`, `3M`, `6M`, `1Y`, `3Y`, `5Y`, `YTD`, `ALL`, `CUSTOM`.
- **`NonTickerEvolutionChart`**: più movimenti nella stessa data di calendario devono essere **rigorosamente aggregati in un unico punto sull'asse X** (mantenendo il saldo progressivo di fine giornata e sommando gli importi/commissioni giornalieri).

### Architettura Importer Modulare (`src/importers/`)
- Ogni nuovo importer deve implementare `NonTickerImporter` (`src/importers/types.ts`: `id`, `name`, `detect`, `parse`) ed essere registrato in `ImporterRegistry` (`src/importers/registry.ts`).
- **`TradeRepublicCsvImporter` (`src/importers/tradeRepublic/TradeRepublicCsvImporter.ts`)**:
  - Deduplicazione su triplo livello: `externalId` (`transaction_id`), regex UUID dentro `notes` dei movimenti già presenti in DB e deduplicazione intra-file.
  - `INTEREST_PAYMENT`: calcola `netReturn = |amount| - |tax|` con `isReinvested: true`.
  - `TAX_OPTIMIZATION`: legge la colonna `tax` (poiché `amount` è spesso `0`) distinguendo tra `STAMP_DUTY_PORTFOLIO`, `STAMP_DUTY_CASH` e rimborsi `OTHER_INFLOW`.
  - `TRADING` / `BUY` / `SELL`: estrae `shares`, `price` e `fee`.

---

## 8. Strumenti (PAC/FIRE/CAGR), Backup/Restore & Convenzioni UI/UX

- **Strumenti (`src/components/ToolsPage.tsx`)**:
  - **Simulatore PAC + FIRE / SWR**: tassi di prelievo sicuro (`2% – 6.5%`) e capitalizzazione selezionabile tra `daily`, `monthly`, `annually` e **`none` (interesse semplice)**.
  - **Calcolatore CAGR**: supporta metodo `percentage` (rendimenti periodali) e `capitals` (capitale iniziale/finale + versamenti).
- **Backup & Restore (`App.tsx`)**:
  - Esportazione JSON integrale di `DBState`.
  - Importazione con due modalità esplicite:
    - **Sovrascrivi (`Overwrite`)**: rimpiazza lo stato preservando `passwordHash` e `passwordSet` della sessione corrente.
    - **Unisci (`Merge`)**: unione/upsert basata su ID su tutte le collezioni (`accounts`, `portfolios`, `transactions`, `transfers`, `otherCosts`, `inflationIndices`, `instrumentGroups`, `nonTickerAccounts`, `nonTickerMovements`, `nonTickerProjects`, `nonTickerMovementTypes`, `tickerConfigs`) e fusione non distruttiva di `priceCache`.
- **Convenzioni UI/UX Obbligatorie**:
  - **Modali**: renderizzare sempre i modali dentro `<ModalPortal>` (`src/components/ModalPortal.tsx`), che monta su `document.body` con scroll-lock a contatore di riferimenti e compensazione scrollbar, evitando clipping da `overflow` o `transform` dei contenitori padre.
  - **Sidebar Sticky Dinamica**: `useStickySidebar` in `App.tsx` usa `ResizeObserver` confrontando `sidebarHeight` con `window.innerHeight - 88 - 48` (non sostituire con CSS sticky statico che taglierebbe i menu su schermi bassi).
  - **Persistenza Preferenze Tabelle**:
    - Tabella transazioni: visibilità colonne in `localStorage` (`gainbusters_visible_cols`) e larghezze in `db.settings.columnWidths`.
    - `NonTickerAnalyticsTable`: preferenze in `localStorage` (`gainbusters_nonticker_table_prefs`) + `db.settings.nonTickerTablePreferences`.
  - **Divieti UI**: mai usare `window.alert`, `window.confirm` nativi o `window.open` (incompatibili con iFrame preview); nessuna telemetria o log di sistema in UI; mantenere sempre accessibile il modale di Disclaimer Legale (su lock screen, impostazioni e footer).

---

## 9. Checklist Obbligatoria Pre-Modifica & Test

Prima di considerare completato qualsiasi intervento sul codice:
1. **Verifica statica & build**:
   - `npm run lint` (`tsc --noEmit` senza errori)
   - `npm run test` (tutte le 5 suite `src/tests/*.test.ts` verdi; in caso di modifiche a persistence/crypto o finance core, eseguire anche `npx tsx --test tests/finance.test.ts tests/persistence.test.ts`)
   - `npm run build` (verifica bundle client + `dist/server.cjs` + `api/dist/index.js`)
2. **Controllo Invarianti per Area Toccata**:
   - **Se tocchi `finance.ts` / `App.tsx` (portafogli)**: verifica Regola 9 (`totalCapitalInvested === 0` a lotti chiusi), non-spreading commissioni `ASSET`/`EXTERNAL`, cancellazione a cascata `TRANSFER_IN`/`TRANSFER_OUT`, `cleanFloatNoise`, dividendi esclusi dai lotti e `otherCosts` su MWRR.
   - **Se tocchi `syncPrices.ts` / `QuotesHistoryViewer.tsx` / `server.ts`**: verifica ISIN 12 char + caching `instrumentId` L&S, purge weekend non-crypto, fallback `.MI`/`.DE`, soglie editor `>=30%`/`>=50%`, nessun leak di `passwordHash` in `GET /api/db`.
   - **Se tocchi `storageService.ts` / `crypto.ts` / `indexedDB.ts`**: verifica chunked Base64, `flushPendingSaves()` prima di cambio stato/logout, `purgeStorageCache()` su cambio file/vault, normalizzazione campi in `POST /api/db`.
   - **Se tocchi `nonTickerFinance.ts` / `importers/`**: verifica `STAMP_DUTY_PORTFOLIO` vs `isAccountCostMovement`, deduplicazione multi-progetto, collasso date in `NonTickerEvolutionChart`, protezione eliminazione tipologie custom referenziate, deduplicazione `externalId` + UUID nell'importer.
   - **Se tocchi UI / CSS**: verifica resa in tema chiaro (`html:not(.dark)`), `<ModalPortal>`, `QuantityDisplay`, layout RTL (`dir="rtl"`).
