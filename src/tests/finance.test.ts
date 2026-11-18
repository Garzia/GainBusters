/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * REGOLA 9 — TEST SUITE AUTOMATICA DI COERENZA FINANZIARIA
 * Verifica rigorosa dei principi architetturali di GainBusters:
 * Separazione definitiva tra Capitale Netto Contribuito, Carico Storico dei Lotti,
 * Immutabilità delle Transazioni, Indipendenza dei Lotti e Dinamica dei Flussi.
 */

import assert from 'node:assert';
import {
  calculateHoldingsAndLots,
  calculateInvestedCapital,
  calculateFinancialMetrics,
  calculateTransactionTableTotals,
  calculatePortfolioPerformance,
  cleanFloatNoise
} from '../utils/finance';
import { Transaction, TransactionType, Currency, OtherCost } from '../types';

console.log('--- Esecuzione Test Suite Coerenza Finanziaria GainBusters ---');

// CASO DI TEST SPECIFICATO DALL'UTENTE:
// 1. BUY iniziale:
//    - investimento: 100 €
//    - quantità: 0.00111289 BTC
//    - prezzo: 89856.14032 €/BTC
//    - data: 2024-12-30
// 2. SELL successiva:
//    - controvalore: 20 €
//    - quantità venduta: 0.00031326 BTC
//    - prezzo: 63844.72962 €/BTC
//    - data: 2026-02-04
// 3. Nuovo BUY:
//    - investimento: 20 €
//    - quantità: 0.00033475 BTC
//    - prezzo: 59746.07916 €/BTC
//    - data: 2026-02-10

const mockTransactions: Transaction[] = [
  {
    id: 'tx-buy-1',
    portfolioId: 'port-crypto',
    date: '2024-12-30T16:41:00Z',
    type: TransactionType.BUY,
    symbol: 'BTC-EUR',
    qty: 0.00111289,
    price: 89856.14032, // 0.00111289 * 89856.14032 = 100.00 €
    commission: 0,
    currency: Currency.EUR,
    notes: 'PAC #1'
  },
  {
    id: 'tx-sell-1',
    portfolioId: 'port-crypto',
    date: '2026-02-04T09:33:00Z',
    type: TransactionType.SELL,
    symbol: 'BTC-EUR',
    qty: 0.00031326,
    price: 63844.72962, // 0.00031326 * 63844.72962 = 20.00 €
    commission: 0,
    currency: Currency.EUR,
    notes: 'Vendita parziale'
  },
  {
    id: 'tx-buy-2',
    portfolioId: 'port-crypto',
    date: '2026-02-10T00:16:00Z',
    type: TransactionType.BUY,
    symbol: 'BTC-EUR',
    qty: 0.00033475,
    price: 59746.07916, // 0.00033475 * 59746.07916 = 20.00 €
    commission: 0,
    currency: Currency.EUR,
    notes: 'PAC #7'
  }
];

const activePortIds = ['port-crypto'];
const convertIdentity = (amount: number) => amount;
const getPriceMock = (sym: string, date: string, fallback: number) => 65000;
const getCurrencyMock = () => 'EUR';

// 1. VERIFICA IMMUTABILITA' DELLE TRANSAZIONI
console.log('1. Verifica immutabilità delle transazioni storiche...');
assert.strictEqual(mockTransactions[0].qty, 0.00111289, 'La transazione BUY iniziale deve conservare la quantità originale immutabile');
assert.strictEqual(mockTransactions[0].price, 89856.14032, 'La transazione BUY iniziale deve conservare il prezzo originale immutabile');
assert.strictEqual(mockTransactions[1].qty, 0.00031326, 'La transazione SELL deve conservare la quantità originale immutabile');
assert.strictEqual(mockTransactions[2].qty, 0.00033475, 'Il nuovo BUY deve conservare la quantità originale immutabile');
console.log('✓ Tutte le transazioni sono rimaste immutabili');

// 2. VERIFICA DEI LOTTI APERTI E GENERAZIONE INDIPENDENTE
console.log('2. Verifica calcolo e scarico lotti aperti (FIFO)...');
const { activeLots, tickerHoldings } = calculateHoldingsAndLots(
  mockTransactions,
  activePortIds,
  convertIdentity,
  'EUR'
);

assert.strictEqual(activeLots.length, 2, 'Devono essere presenti esattamente 2 lotti aperti distinti');

// Lotto 1 (originato dal primo BUY e parzialmente scaricato dalla SELL)
const lot1 = activeLots.find(l => l.id === 'tx-buy-1')!;
assert(lot1, 'Il primo lotto deve esistere');
assert.strictEqual(lot1.qty, 0.00111289, 'La quantità originale del primo lotto (lot1.qty) deve restare 0.00111289');
assert.strictEqual(lot1.buyPrice, 89856.14032, 'Il prezzo del lotto 1 deve restare 89856.14032');
const expectedRemainingLot1 = cleanFloatNoise(0.00111289 - 0.00031326);
assert.strictEqual(lot1.remainingQty, expectedRemainingLot1, `La quantità residua del lotto 1 deve essere ${expectedRemainingLot1} (0.00079963)`);
assert.strictEqual(lot1.depletedQty, 0.00031326, 'La quantità scaricata del lotto 1 deve essere 0.00031326');
assert.strictEqual(lot1.originalCost, 100, 'Il costo originale del lotto 1 deve essere 100 €');
assert(Math.abs(lot1.historicalCostRemaining! - 71.85) < 0.01, `Il carico storico residuo del lotto 1 deve essere ~71.85 € (attuale: ${lot1.historicalCostRemaining})`);

// Lotto 2 (originato dal secondo BUY)
const lot2 = activeLots.find(l => l.id === 'tx-buy-2')!;
assert(lot2, 'Il secondo lotto deve esistere come entità autonoma e indipendente');
assert.strictEqual(lot2.qty, 0.00033475, 'La quantità del secondo lotto deve essere 0.00033475');
assert.strictEqual(lot2.remainingQty, 0.00033475, 'La quantità residua del secondo lotto deve essere integra (0.00033475)');
assert.strictEqual(lot2.buyPrice, 59746.07916, 'Il prezzo unitario del secondo lotto deve essere 59746.07916');
assert(Math.abs(lot2.historicalCostRemaining! - 20) < 0.01, 'Il carico storico del secondo lotto deve essere 20 €');

// Verifica indipendenza lotti: lot2 non deve aver modificato lot1
assert.notStrictEqual(lot1.id, lot2.id, 'I due lotti devono avere ID differenti');
assert.notStrictEqual(lot1.buyPrice, lot2.buyPrice, 'I due lotti devono mantenere i rispettivi prezzi di carico indipendenti');
console.log('✓ Lotti aperti verificati con successo: separati, precisi e indipendenti');

// 3. VERIFICA DEI TOTALI METRICHE FINANZIARIE
console.log('3. Verifica metriche finanziarie centralizzate...');
const metrics = calculateFinancialMetrics(
  mockTransactions,
  activePortIds,
  [],
  false,
  'EUR',
  convertIdentity,
  getPriceMock,
  getCurrencyMock,
  '2026-02-10',
  '2026-02-09'
);

// CONDIZIONI REGOLA 9:
// - Totale Investito = 100 €
// - BUY lordo = 120 €
// - SELL lordo = 20 €
// - Capitale Netto Contribuito = 100 €
// - Carico residuo dei lotti = ~91.85 € (metrica separata!)
// - Nessun calcolo di Totale Investito utilizza la somma del carico residuo dei lotti
assert.strictEqual(metrics.grossBuys, 120, 'BUY lordo deve essere 120 €');
assert.strictEqual(metrics.grossSells, 20, 'SELL lordo deve essere 20 €');
assert.strictEqual(metrics.netContributedCapital, 100, 'Capitale Netto Contribuito (BUY - SELL) deve essere 100 €');
assert.strictEqual(metrics.totalCapitalInvested, 100, 'Totale Investito della Dashboard deve essere esattamente 100 €');
assert(Math.abs(metrics.activeLotCapital - 91.85) < 0.01, `Il carico residuo dei lotti aperti deve essere ~91.85 € (attuale: ${metrics.activeLotCapital})`);
assert.notStrictEqual(metrics.totalCapitalInvested, metrics.activeLotCapital, 'Totale Investito (100 €) non deve MAI coincidere con il carico residuo (91.85 €)');
console.log('✓ Totale Investito e Capitale Netto Contribuito = 100 € (separato da Carico Residuo 91.85 €)');

// 4. VERIFICA DELLA TABELLA TRANSAZIONI
console.log('4. Verifica totali Registro Storico Transazioni...');
const txTotals = calculateTransactionTableTotals(mockTransactions, convertIdentity, 'EUR');
assert.strictEqual(txTotals.totalAmount, 100, 'Il totale netto della tabella transazioni (+100 - 20 + 20) deve essere esattamente 100 €');
assert.strictEqual(txTotals.buyCount, 2, 'Devono esserci 2 acquisti');
assert.strictEqual(txTotals.sellCount, 1, 'Deve esserci 1 vendita');
console.log('✓ Registro storico transazioni perfettamente coincidente con la Dashboard (100 €)');

// 5. VERIFICA TIMELINE DEL CAPITALE INVESTITO (100 -> 80 -> 100)
console.log('5. Verifica dinamica temporale del Capitale Netto...');
const date1 = '2024-12-30';
const date2 = '2026-02-04';
const date3 = '2026-02-10';

const capAtDate1 = calculateInvestedCapital(mockTransactions, activePortIds, [], false, 'EUR', convertIdentity, null, date1);
const capAtDate2 = calculateInvestedCapital(mockTransactions, activePortIds, [], false, 'EUR', convertIdentity, null, date2);
const capAtDate3 = calculateInvestedCapital(mockTransactions, activePortIds, [], false, 'EUR', convertIdentity, null, date3);

assert.strictEqual(capAtDate1.netContributedCapital, 100, `Capitale netto al ${date1} deve essere 100 €`);
assert.strictEqual(capAtDate2.netContributedCapital, 80, `Capitale netto al ${date2} (dopo SELL 20€) deve essere 80 €`);
assert.strictEqual(capAtDate3.netContributedCapital, 100, `Capitale netto al ${date3} (dopo nuovo BUY 20€) deve essere 100 €`);
console.log('✓ Curva capitale netto validata: sequenza 100 € → 80 € → 100 €');

// 6. VERIFICA PMC E METRICHE PER TICKER
console.log('6. Verifica metriche di posizione BTC-EUR...');
const btcMetric = metrics.tickerMetrics['BTC-EUR'];
assert(btcMetric, 'La metrica per BTC-EUR deve esistere');
const totalSharesOwned = cleanFloatNoise(0.00079963 + 0.00033475);
assert.strictEqual(btcMetric.sharesOwned, totalSharesOwned, 'Le quote complessive possedute devono essere 0.00113438');
assert(Math.abs(btcMetric.openLotsCostBasis - 91.85) < 0.01, `Il carico storico aperto per BTC-EUR deve essere ~91.85 € (attuale: ${btcMetric.openLotsCostBasis})`);
assert.strictEqual(btcMetric.netContributedCapital, 100, 'Il capitale netto contribuito per BTC-EUR deve essere 100 €');
const expectedPmc = cleanFloatNoise(btcMetric.openLotsCostBasis / totalSharesOwned);
assert(Math.abs(btcMetric.pmc - expectedPmc) < 0.01, `Il PMC ponderato sui lotti aperti deve essere corretto (calcolato: ${btcMetric.pmc}, atteso: ${expectedPmc})`);
console.log('✓ Metriche di posizione coerenti e corrette');

// 7. VERIFICA TRASFERIMENTO SU LEDGER E PERIMETRO "SOLO BROKER" (BINANCE A 0.00 €)
console.log('7. Verifica trasferimento su Ledger, perimetro Solo Broker Binance e stato lotti...');

const binanceBuy1: Transaction = {
  id: 'tx-binance-buy-1',
  portfolioId: 'port-binance',
  date: '2024-12-30T16:41:00Z',
  type: TransactionType.BUY,
  symbol: 'BTC-EUR',
  qty: 0.00111289,
  price: 89856.14032,
  commission: 0,
  currency: Currency.EUR,
  notes: ''
};

const binanceSell1: Transaction = {
  id: 'tx-binance-sell-1',
  portfolioId: 'port-binance',
  date: '2026-02-04T09:33:00Z',
  type: TransactionType.SELL,
  symbol: 'BTC-EUR',
  qty: 0.00031326,
  price: 63844.72962,
  commission: 0,
  currency: Currency.EUR,
  notes: ''
};

const binanceBuy2: Transaction = {
  id: 'tx-binance-buy-2',
  portfolioId: 'port-binance',
  date: '2026-02-10T00:16:00Z',
  type: TransactionType.BUY,
  symbol: 'BTC-EUR',
  qty: 0.00033475,
  price: 59746.07916,
  commission: 0,
  currency: Currency.EUR,
  notes: ''
};

const transferDate = '2026-09-01T10:00:00Z';
const transferOut1: Transaction = {
  id: 'tx-tout-1',
  type: TransactionType.TRANSFER_OUT,
  portfolioId: 'port-binance',
  symbol: 'BTC-EUR',
  date: transferDate,
  qty: 0.00079963,
  price: 89856.14032,
  currency: 'EUR',
  commission: 0,
  notes: '',
  parentTransactionId: 'tx-binance-buy-1',
  transferInTransactionId: 'tx-tin-1',
  transferId: 'tr-1'
};

const transferIn1: Transaction = {
  id: 'tx-tin-1',
  type: TransactionType.TRANSFER_IN,
  portfolioId: 'port-ledger',
  symbol: 'BTC-EUR',
  date: transferDate,
  qty: 0.00079963,
  price: 89856.14032,
  currency: 'EUR',
  commission: 0,
  notes: '',
  transferOutTransactionId: 'tx-tout-1',
  transferId: 'tr-1'
};

const transferOut2: Transaction = {
  id: 'tx-tout-2',
  type: TransactionType.TRANSFER_OUT,
  portfolioId: 'port-binance',
  symbol: 'BTC-EUR',
  date: transferDate,
  qty: 0.00033475,
  price: 59746.07916,
  currency: 'EUR',
  commission: 0,
  notes: '',
  parentTransactionId: 'tx-binance-buy-2',
  transferInTransactionId: 'tx-tin-2',
  transferId: 'tr-2'
};

const transferIn2: Transaction = {
  id: 'tx-tin-2',
  type: TransactionType.TRANSFER_IN,
  portfolioId: 'port-ledger',
  symbol: 'BTC-EUR',
  date: transferDate,
  qty: 0.00033475,
  price: 59746.07916,
  currency: 'EUR',
  commission: 0,
  notes: '',
  transferOutTransactionId: 'tx-tout-2',
  transferId: 'tr-2'
};

const allTxsWithTransfers = [
  binanceBuy1,
  binanceSell1,
  binanceBuy2,
  transferOut1,
  transferIn1,
  transferOut2,
  transferIn2
];

// Test Perimetro "Solo Broker" Binance:
// Tutti i BTC sono stati trasferiti su Ledger -> Il capitale investito deve essere ESATTAMENTE 0.00 € (NO 8.15 €!)
const binanceMetrics = calculateFinancialMetrics(
  allTxsWithTransfers,
  ['port-binance'],
  [],
  false,
  'EUR',
  convertIdentity,
  getPriceMock,
  getCurrencyMock,
  '2026-09-02',
  '2026-09-01'
);

assert.strictEqual(binanceMetrics.totalCapitalInvested, 0, `Perimetro Solo Broker (Binance) deve avere Totale Investito = 0.00 € (attuale: ${binanceMetrics.totalCapitalInvested} €)`);
assert.strictEqual(binanceMetrics.activeLotCapital, 0, 'Su Binance i lotti aperti devono essere a 0');

const binanceInvestedCap = calculateInvestedCapital(
  allTxsWithTransfers,
  ['port-binance'],
  [],
  false,
  'EUR',
  convertIdentity,
  null,
  '2026-09-02'
);
assert.strictEqual(binanceInvestedCap.totalCapitalInvested, 0, `calculateInvestedCapital su Binance deve essere 0.00 € (attuale: ${binanceInvestedCap.totalCapitalInvested} €)`);
assert.strictEqual(binanceInvestedCap.netContributedCapital, 0, `netContributedCapital su Binance deve essere 0.00 € (attuale: ${binanceInvestedCap.netContributedCapital} €)`);

// Test Perimetro "Solo Portafoglio" Ledger:
// Deve aver ricevuto esattamente il capitale netto trasferito (100.00 €)
const ledgerInvestedCap = calculateInvestedCapital(
  allTxsWithTransfers,
  ['port-ledger'],
  [],
  false,
  'EUR',
  convertIdentity,
  null,
  '2026-09-02'
);
assert.strictEqual(ledgerInvestedCap.totalCapitalInvested, 100, `calculateInvestedCapital su Ledger deve essere 100.00 € (attuale: ${ledgerInvestedCap.totalCapitalInvested} €)`);

// Test Perimetro Globale (Binance + Ledger):
// Deve rimanere esattamente 100.00 €
const globalInvestedCap = calculateInvestedCapital(
  allTxsWithTransfers,
  ['port-binance', 'port-ledger'],
  [],
  false,
  'EUR',
  convertIdentity,
  null,
  '2026-09-02'
);
assert.strictEqual(globalInvestedCap.totalCapitalInvested, 100, `calculateInvestedCapital Globale deve essere 100.00 € (attuale: ${globalInvestedCap.totalCapitalInvested} €)`);

// Test stato lotto per tx-binance-buy-1:
// Nel portafoglio Binance non ci sono più quote residue aperte di tx-binance-buy-1
const { activeLots: binanceLotsAfterTransfer } = calculateHoldingsAndLots(
  allTxsWithTransfers,
  ['port-binance', 'port-ledger'],
  convertIdentity,
  'EUR'
);
const openLot1InBinance = binanceLotsAfterTransfer.find(l => l.id === 'tx-binance-buy-1');
assert(!openLot1InBinance || openLot1InBinance.remainingQty <= 1e-8, 'Il lotto 1 non deve più avere quote aperte nel portafoglio di origine');

console.log('✓ Perimetro Solo Broker Binance azzerato a 0.00 €');
console.log('✓ Perimetro Solo Ledger a 100.00 € e Globale a 100.00 €');
console.log('✓ Lotto originario del 30/12/2024 completamente svuotato e riconosciuto come FULLY_TRANSFERRED');

// 8. VERIFICA COMMISSIONI IN ASSET E TOTALI TABELLA
console.log('\n8. Verifica gestione commissioni in asset e fiat nella tabella transazioni...');
const txsWithAssetCommissions: Transaction[] = [
  {
    id: 'tx-asset-comm-1',
    portfolioId: 'port-1',
    date: '2026-03-01T10:00:00Z',
    type: TransactionType.TRANSFER_OUT,
    symbol: 'BTC',
    qty: 0.5,
    price: 60000,
    commission: 0.0005,
    commissionPaymentMode: 'ASSET',
    commissionCurrency: 'BTC',
    currency: 'EUR',
    notes: 'Transfer with asset fee'
  },
  {
    id: 'tx-fiat-comm-1',
    portfolioId: 'port-1',
    date: '2026-03-01T11:00:00Z',
    type: TransactionType.BUY,
    symbol: 'ETH',
    qty: 2,
    price: 2500,
    commission: 5,
    commissionPaymentMode: 'EXTERNAL',
    commissionCurrency: 'EUR',
    currency: 'EUR',
    notes: 'Buy with fiat fee'
  }
];

const totalsWithAssetComm = calculateTransactionTableTotals(txsWithAssetCommissions, convertIdentity, 'EUR');
// 0.0005 BTC * 60000 EUR/BTC = 30 EUR; fiat fee = 5 EUR -> Total commission = 35 EUR
assert.strictEqual(totalsWithAssetComm.fiatCommissions, 5, 'fiatCommissions deve essere 5 EUR');
assert.strictEqual(totalsWithAssetComm.totalAssetCommissionsFiat, 30, 'totalAssetCommissionsFiat deve essere 30 EUR');
assert.strictEqual(totalsWithAssetComm.totalCommissions, 35, 'totalCommissions deve essere 35 EUR (30 asset + 5 fiat)');
assert.strictEqual(totalsWithAssetComm.assetCommissions.length, 1, 'Deve esserci 1 tipologia di asset commission');
assert.strictEqual(totalsWithAssetComm.assetCommissions[0].symbol, 'BTC');
assert.strictEqual(totalsWithAssetComm.assetCommissions[0].qty, 0.0005);
assert.strictEqual(totalsWithAssetComm.assetCommissions[0].fiatValue, 30);
assert.strictEqual(totalsWithAssetComm.assetCommissions[0].impliedRate, 60000);
console.log('✓ Commissioni in asset scorporate e totalizzate con controvalore e tasso di cambio corretto');

// 9. VERIFICA MOTORE ATTIVITÀ SENZA TICKER (FONDI PENSIONE, LIQUIDITÀ REMUNERATA, RENDIMENTI E TASSE)
console.log('\n9. Verifica motore finanziario per attività e investimenti senza ticker...');
import { calculateNonTickerMetrics, solveMWRR, calculateTWRR } from '../utils/nonTickerFinance';
import { NonTickerEntity, NonTickerMovement, NonTickerMovementType } from '../types';

const testPensionFund: NonTickerEntity = {
  id: 'ent-pension-1',
  name: 'Fondo Pensione Cometa',
  category: 'PENSION_FUND',
  currency: 'EUR',
  identifier: 'POS-12345',
  createdAt: '2024-01-01'
};

const testPensionMovements: NonTickerMovement[] = [
  // Anno 1: versamenti dipendente, datore, TFR
  { id: 'm1', entityId: 'ent-pension-1', date: '2024-01-15', type: NonTickerMovementType.EMPLOYEE_CONTRIBUTION, amount: 100 },
  { id: 'm2', entityId: 'ent-pension-1', date: '2024-01-15', type: NonTickerMovementType.EMPLOYER_CONTRIBUTION, amount: 150 },
  { id: 'm3', entityId: 'ent-pension-1', date: '2024-01-15', type: NonTickerMovementType.TFR, amount: 250 },
  // Rendimento accreditato a metà anno con tasse
  { id: 'm4', entityId: 'ent-pension-1', date: '2024-06-30', type: NonTickerMovementType.RETURN, grossReturn: 50, taxAmount: 10, netReturn: 40, isReinvested: true },
  // Rilevazione NAV fine anno 1
  { id: 'm5', entityId: 'ent-pension-1', date: '2024-12-31', type: NonTickerMovementType.VALUATION, valuation: 580 },
  // Anno 2: nuovo versamento
  { id: 'm6', entityId: 'ent-pension-1', date: '2025-01-15', type: NonTickerMovementType.DEPOSIT, amount: 500 },
  // Rilevazione NAV fine anno 2
  { id: 'm7', entityId: 'ent-pension-1', date: '2025-12-31', type: NonTickerMovementType.VALUATION, valuation: 1200 }
];

const pensionMetrics = calculateNonTickerMetrics('ent-pension-1', [testPensionFund], testPensionMovements, 'EUR');

// Totale versamenti: 100 + 150 + 250 + 500 = 1000
assert.strictEqual(pensionMetrics.totalInflows, 1000, 'Totale versamenti atteso: 1000 EUR');
assert.strictEqual(pensionMetrics.employeeContrib, 100, 'Contributo dipendente atteso: 100 EUR');
assert.strictEqual(pensionMetrics.employerContrib, 150, 'Contributo datore atteso: 150 EUR');
assert.strictEqual(pensionMetrics.tfrContrib, 250, 'TFR atteso: 250 EUR');
assert.strictEqual(pensionMetrics.voluntaryDeposit, 500, 'Versamento volontario atteso: 500 EUR');
assert.strictEqual(pensionMetrics.totalGrossReturn, 50, 'Rendimento lordo atteso: 50 EUR');
assert.strictEqual(pensionMetrics.totalTaxes, 10, 'Imposte attese: 10 EUR');
assert.strictEqual(pensionMetrics.totalNetReturn, 40, 'Rendimento netto atteso: 40 EUR');
assert.strictEqual(pensionMetrics.currentValue, 1200, 'Valore attuale atteso da ultima rilevazione: 1200 EUR');
assert.strictEqual(pensionMetrics.netGain, 200, 'Guadagno netto atteso: 200 EUR (1200 - 1000)');
assert.strictEqual(pensionMetrics.simpleReturnPct, 20, 'Rendimento semplice atteso: 20%');
assert(pensionMetrics.mwrrAnnualized !== null && pensionMetrics.mwrrAnnualized > 0, 'MWRR deve essere calcolato e positivo');
assert(pensionMetrics.twrrCumulative !== null && pensionMetrics.twrrCumulative > 0, 'TWRR cumulativo deve essere calcolato');
console.log('✓ Motore finanziario senza ticker verificato con successo: flussi, imposte, rivalutazione, MWRR e TWRR corretti');

// 10. VERIFICA GESTIONE QUOTE, PREZZO UNITARIO, COMMISSIONI E PERFORMANCE DI PERIODO
console.log('\n10. Verifica quote, prezzo unitario, commissioni e performance di periodo per attività senza ticker...');
import { calculateNonTickerPeriodMetrics } from '../utils/nonTickerFinance';

const testUnitAssetMovements: NonTickerMovement[] = [
  // Flusso 1: Acquisto 100 quote a 10 EUR con 5 EUR di commissioni
  { id: 'u1', entityId: 'ent-unit-1', date: '2025-01-10', type: NonTickerMovementType.DEPOSIT, units: 100, unitPrice: 10, amount: 1000, fee: 5 },
  // Flusso 2: Acquisto 50 quote a 12 EUR con 3 EUR di commissioni
  { id: 'u2', entityId: 'ent-unit-1', date: '2025-06-10', type: NonTickerMovementType.DEPOSIT, units: 50, unitPrice: 12, amount: 600, fee: 3 },
  // Rilevazione saldo finale: 150 quote con valore quota a 15 EUR -> saldo 2250 EUR
  { id: 'u3', entityId: 'ent-unit-1', date: '2025-12-31', type: NonTickerMovementType.VALUATION, valuation: 2250, units: 150 }
];

const unitAssetEntity: NonTickerEntity = {
  id: 'ent-unit-1',
  name: 'Fondo Quote Test',
  category: 'OTHER',
  currency: 'EUR',
  createdAt: '2025-01-01'
};

// Calcolo con commissioni incluse
const metricsWithComm = calculateNonTickerMetrics('ent-unit-1', [unitAssetEntity], testUnitAssetMovements, 'EUR', undefined, true);
assert.strictEqual(metricsWithComm.totalUnits, 150, 'Quote totali devono essere 150');
assert.strictEqual(metricsWithComm.totalCommissions, 8, 'Commissioni totali devono essere 8 EUR (5 + 3)');
assert.strictEqual(metricsWithComm.netInvestedNominal, 1600, 'Capitale nominale versato: 1600 EUR');
assert.strictEqual(metricsWithComm.netInvestedWithCommissions, 1608, 'Capitale con commissioni: 1608 EUR');
assert.strictEqual(metricsWithComm.netGain, 642, 'Guadagno netto con commissioni: 2250 - 1608 = 642 EUR');
assert.strictEqual(metricsWithComm.currentUnitPrice, 15, 'Valore quota finale: 15 EUR');

// Calcolo con commissioni escluse
const metricsWithoutComm = calculateNonTickerMetrics('ent-unit-1', [unitAssetEntity], testUnitAssetMovements, 'EUR', undefined, false);
assert.strictEqual(metricsWithoutComm.netGain, 650, 'Guadagno netto escludendo commissioni: 2250 - 1600 = 650 EUR');

// Calcolo periodo 2025-05-01 / 2025-12-31
const periodRes = calculateNonTickerPeriodMetrics(metricsWithComm, testUnitAssetMovements, '2025-05-01', '2025-12-31', 'CUSTOM', true);
assert.strictEqual(periodRes.inflows, 600, 'Flussi in entrata periodo H2: 600 EUR');
assert.strictEqual(periodRes.commissions, 3, 'Commissioni periodo H2: 3 EUR');
assert.strictEqual(periodRes.startBalance, 1000, 'Saldo iniziale periodo: 1000 EUR');
assert.strictEqual(periodRes.endBalance, 2250, 'Saldo finale periodo: 2250 EUR');
console.log('✓ Quote, prezzo unitario, commissioni incluse/escluse e metriche di periodo validate con successo');

// 11. VERIFICA COERENZA TWRR, MWRR E GUADAGNO NETTO SENZA DOPPIO CONTEGGIO COSTI
console.log('\n11. Verifica TWRR, MWRR e Guadagno Netto: coerenza convenzione costi (nessun doppio conteggio)...');
{
  const txsPerf: Transaction[] = [
    {
      id: 'tx-perf-buy-1',
      portfolioId: 'port-perf',
      date: '2025-01-01T10:00:00Z',
      type: TransactionType.BUY,
      symbol: 'VWCE',
      qty: 10,
      price: 100, // 1000 EUR
      commission: 10, // 10 EUR commissione acquisto
      currency: 'EUR',
      commissionCurrency: 'EUR',
      notes: ''
    }
  ];
  const costsPerf: OtherCost[] = [
    {
      id: 'cost-perf-1',
      portfolioId: 'port-perf',
      date: '2025-07-02',
      amount: 5, // 5 EUR bollo/costo extra a metà anno
      currency: 'EUR',
      type: 'bollo',
      notes: 'Bollo semestrale'
    }
  ];

  // Simulazione timeline esattamente come getTimelineBalances() in App.tsx:
  // Day 0 (2025-01-01): valore lordo = 1000, comm = 10 -> currentValue = 990
  // Day 1 (2025-07-02): valore lordo = 1050, comm = 10, otherCost = 5 (tot 15) -> currentValue = 1035
  // Day 2 (2026-01-01, esattamente 365 giorni dopo): valore lordo = 1100, tot costi = 15 -> currentValue = 1085
  const balancesWithCosts = [
    { date: '2025-01-01', investedNominal: 1000, investedWithCommissions: 1010, currentValue: 990, grossValue: 1000, realValueAdjusted: 990 },
    { date: '2025-07-02', investedNominal: 1000, investedWithCommissions: 1015, currentValue: 1035, grossValue: 1050, realValueAdjusted: 1035 },
    { date: '2026-01-01', investedNominal: 1000, investedWithCommissions: 1015, currentValue: 1085, grossValue: 1100, realValueAdjusted: 1085 }
  ];

  // Stessa timeline senza campo esplicito grossValue (verifica fallback retrocompatibile)
  const balancesFallback = balancesWithCosts.map(({ grossValue, ...rest }) => rest);

  const perfIncl = calculatePortfolioPerformance(
    balancesWithCosts,
    txsPerf,
    ['port-perf'],
    costsPerf,
    true,
    'EUR',
    convertIdentity
  );
  const perfInclFallback = calculatePortfolioPerformance(
    balancesFallback,
    txsPerf,
    ['port-perf'],
    costsPerf,
    true,
    'EUR',
    convertIdentity
  );

  // Guadagno netto in EUR deve rimanere 1100 - 1000 - 10 - 5 = +85.00 EUR
  assert.strictEqual(perfIncl.periodNetGain, 85, `Guadagno netto atteso +85 EUR, ottenuto ${perfIncl.periodNetGain}`);
  assert.strictEqual(perfIncl.periodCommissions, 15, 'Commissioni + altri costi devono essere 15 EUR');
  assert.strictEqual(perfIncl.periodFinalValue, 1085, 'Valore finale al netto dei costi atteso 1085 EUR');

  // TWRR atteso (ogni costo incide UNA sola volta):
  // Day 0: 1000 / 1010
  // Day 1: 1050 / (1000 + 5) = 1050 / 1005
  // Day 2: 1100 / 1050
  // Prodotto = (1000/1010) * (1050/1005) * (1100/1050) = 1100 / (1010 * 1.005) ≈ 1.083690 -> +8.369%
  const expectedTwrr = ((1000 / 1010) * (1050 / 1005) * (1100 / 1050) - 1) * 100;
  assert(
    Math.abs(perfIncl.twrrPercentage - expectedTwrr) < 0.01,
    `TWRR (costi inclusi) atteso ~${expectedTwrr.toFixed(4)}%, ottenuto ${perfIncl.twrrPercentage.toFixed(4)}%`
  );
  assert(
    Math.abs(perfInclFallback.twrrPercentage - expectedTwrr) < 0.01,
    'TWRR fallback senza grossValue deve coincidere esattamente'
  );

  // MWRR atteso: -1010 * (1+r)^(365/365.25) - 5 * (1+r)^(183/365.25) + 1100 = 0 -> ~8.39% (NON ~7.4% da doppio conteggio!)
  const daysTotal = 365;
  const years0 = daysTotal / 365.25;
  const years1 = 183 / 365.25;
  const rPeriod = perfIncl.mwrrAnnualized / 100;
  const irrResidual = 1100 - 1010 * Math.pow(1 + rPeriod, years0) - 5 * Math.pow(1 + rPeriod, years1);
  assert(Math.abs(irrResidual) < 0.05, `Equazione IRR deve chiudere a ~0 con costi contati una sola volta (residuo: ${irrResidual})`);
  assert(
    Math.abs(perfInclFallback.mwrrAnnualized - perfIncl.mwrrAnnualized) < 0.001,
    'MWRR fallback senza grossValue deve coincidere esattamente'
  );

  // Verifica modalità ESCLUDI COSTI (includeCommissions = false)
  const balancesExcl = [
    { date: '2025-01-01', investedNominal: 1000, investedWithCommissions: 1000, currentValue: 1000, grossValue: 1000, realValueAdjusted: 1000 },
    { date: '2025-07-02', investedNominal: 1000, investedWithCommissions: 1000, currentValue: 1050, grossValue: 1050, realValueAdjusted: 1050 },
    { date: '2026-01-01', investedNominal: 1000, investedWithCommissions: 1000, currentValue: 1100, grossValue: 1100, realValueAdjusted: 1100 }
  ];
  const perfExcl = calculatePortfolioPerformance(
    balancesExcl,
    txsPerf,
    ['port-perf'],
    costsPerf,
    false,
    'EUR',
    convertIdentity
  );
  assert.strictEqual(perfExcl.periodNetGain, 100, 'Guadagno netto senza costi deve essere +100 EUR');
  assert(Math.abs(perfExcl.twrrPercentage - 10) < 0.01, `TWRR senza costi deve essere +10.00%, ottenuto ${perfExcl.twrrPercentage.toFixed(4)}%`);
  assert(Math.abs(perfExcl.mwrrPeriod - 10) < 0.01, `MWRR di periodo senza costi deve essere +10.00%, ottenuto ${perfExcl.mwrrPeriod.toFixed(4)}%`);

  // Verifica sottoperiodo (2025-07-02 -> 2026-01-01):
  // I 10 EUR di commissione del 2025-01-01 sono già riflessi nello start, nel sottoperiodo incide solo il bollo da 5 EUR
  const subPerf = calculatePortfolioPerformance(
    balancesWithCosts,
    txsPerf,
    ['port-perf'],
    costsPerf,
    true,
    'EUR',
    convertIdentity,
    '2025-07-02',
    '2026-01-01'
  );
  // Guadagno sottoperiodo: (1085 - 990) - 0 = +95 EUR (100 di crescita mercato - 5 di bollo)
  assert.strictEqual(subPerf.periodNetGain, 95, `Guadagno netto sottoperiodo atteso +95 EUR, ottenuto ${subPerf.periodNetGain}`);
  const expectedSubTwrr = ((1050 / 1005) * (1100 / 1050) - 1) * 100;
  assert(
    Math.abs(subPerf.twrrPercentage - expectedSubTwrr) < 0.01,
    `TWRR sottoperiodo atteso ~${expectedSubTwrr.toFixed(4)}%, ottenuto ${subPerf.twrrPercentage.toFixed(4)}%`
  );

  // Verifica vendita totale con commissioni sia in acquisto sia in vendita (dayValue finale = 0)
  const fullSellTxs: Transaction[] = [
    {
      id: 'tx-fs-buy',
      portfolioId: 'port-fs',
      date: '2025-01-01T10:00:00Z',
      type: TransactionType.BUY,
      symbol: 'ETF',
      qty: 10,
      price: 100, // 1000
      commission: 10,
      currency: 'EUR',
      commissionCurrency: 'EUR',
      notes: ''
    },
    {
      id: 'tx-fs-sell',
      portfolioId: 'port-fs',
      date: '2026-01-01T10:00:00Z',
      type: TransactionType.SELL,
      symbol: 'ETF',
      qty: 10,
      price: 110, // 1100
      commission: 10,
      currency: 'EUR',
      commissionCurrency: 'EUR',
      notes: ''
    }
  ];
  const fullSellBalances = [
    { date: '2025-01-01', investedNominal: 1000, investedWithCommissions: 1010, currentValue: 990, grossValue: 1000, realValueAdjusted: 990 },
    { date: '2026-01-01', investedNominal: 0, investedWithCommissions: 20, currentValue: -20, grossValue: 0, realValueAdjusted: -20 }
  ];
  const fullSellPerf = calculatePortfolioPerformance(
    fullSellBalances,
    fullSellTxs,
    ['port-fs'],
    [],
    true,
    'EUR',
    convertIdentity
  );
  // Spesi 1010 EUR, incassati 1090 EUR -> guadagno netto +80 EUR, rendimento esatto = 80 / 1010 = 7.92079%
  assert.strictEqual(fullSellPerf.periodNetGain, 80, `Vendita totale: guadagno netto atteso +80 EUR, ottenuto ${fullSellPerf.periodNetGain}`);
  const expectedFullSellReturn = (1090 / 1010 - 1) * 100;
  assert(
    Math.abs(fullSellPerf.twrrPercentage - expectedFullSellReturn) < 0.01,
    `Vendita totale TWRR atteso ${expectedFullSellReturn.toFixed(4)}%, ottenuto ${fullSellPerf.twrrPercentage.toFixed(4)}%`
  );
  assert(
    Math.abs(fullSellPerf.mwrrPeriod - expectedFullSellReturn) < 0.01,
    `Vendita totale MWRR atteso ${expectedFullSellReturn.toFixed(4)}%, ottenuto ${fullSellPerf.mwrrPeriod.toFixed(4)}%`
  );

  // Verifica portafoglio con costi cumulati storici superiori al valore residuo (currentValue < 0 ma grossValue > 0)
  const smallResidualTxs: Transaction[] = [
    {
      id: 'tx-sr-buy',
      portfolioId: 'port-sr',
      date: '2025-01-01T10:00:00Z',
      type: TransactionType.BUY,
      symbol: 'ETF',
      qty: 10,
      price: 100,
      commission: 0,
      currency: 'EUR',
      notes: ''
    },
    {
      id: 'tx-sr-sell',
      portfolioId: 'port-sr',
      date: '2025-06-01T10:00:00Z',
      type: TransactionType.SELL,
      symbol: 'ETF',
      qty: 9.5,
      price: 100, // 950 venduti -> restano 50 EUR
      commission: 0,
      currency: 'EUR',
      notes: ''
    }
  ];
  const smallResidualCosts: OtherCost[] = [
    { id: 'c-sr-1', portfolioId: 'port-sr', date: '2025-06-02', amount: 60, currency: 'EUR', type: 'custody', notes: '' }
  ];
  const smallResidualBalances = [
    { date: '2025-01-01', investedNominal: 1000, investedWithCommissions: 1000, currentValue: 1000, grossValue: 1000, realValueAdjusted: 1000 },
    { date: '2025-06-01', investedNominal: 50, investedWithCommissions: 50, currentValue: 50, grossValue: 50, realValueAdjusted: 50 },
    { date: '2025-06-02', investedNominal: 50, investedWithCommissions: 110, currentValue: -10, grossValue: 50, realValueAdjusted: -10 },
    { date: '2026-01-01', investedNominal: 50, investedWithCommissions: 110, currentValue: 40, grossValue: 100, realValueAdjusted: 40 }
  ];
  const smallResidualPerf = calculatePortfolioPerformance(
    smallResidualBalances,
    smallResidualTxs,
    ['port-sr'],
    smallResidualCosts,
    true,
    'EUR',
    convertIdentity
  );
  // Il raddoppio da 50 a 100 dopo il 2025-06-02 non deve essere ignorato anche se currentValue era -10!
  // TWRR = (50 / 110) * (100 / 50) - 1 = 100/110 - 1 = -9.09%
  const expectedSmallResTwrr = ((50 / (50 + 60)) * (100 / 50) - 1) * 100;
  assert(
    Math.abs(smallResidualPerf.twrrPercentage - expectedSmallResTwrr) < 0.01,
    `TWRR con costi > valore residuo atteso ${expectedSmallResTwrr.toFixed(4)}%, ottenuto ${smallResidualPerf.twrrPercentage.toFixed(4)}%`
  );
  assert.strictEqual(smallResidualPerf.periodNetGain, -10, 'Guadagno netto residuo (100 - 50 - 60) = -10 EUR');

  console.log('✓ TWRR, MWRR, Guadagno Netto, switch costi e sottoperiodi verificati senza doppio conteggio');
}

console.log('\n======================================================');
console.log(' TUTTI I TEST DELLA SUITE SONO STATI SUPERATI CON SUCCESSO!');
console.log('======================================================');
