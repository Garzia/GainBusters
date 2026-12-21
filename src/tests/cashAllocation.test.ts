/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Suite di test esaustiva per Salvadanai virtuali (Virtual Cash Allocation)
 * e Monitor Saveback / Cashback configurabile.
 * Copre tutti i 19 criteri di accettazione + non-regressione dei motori finanziari.
 */

import {
  CashAllocationEvent,
  CashPot,
  DBState,
  NonTickerEntity,
  NonTickerMovement,
  NonTickerMovementType,
  SavebackProgramConfig
} from '../types.ts';
import {
  buildCashAllocationTimeline,
  buildEntityAllocationHistoryEntries,
  calculateAggregateCashAllocation,
  calculateEntityCashAllocation,
  computeActualCashBalance,
  isEntityCashAllocationCompatible,
  isReinvestedSavebackMovement,
  normalizeCashAllocationState,
  reorderEntityCashPots,
  sortCashPots,
  validateMovementPotAllocations,
  validateReallocation
} from '../utils/cashAllocation.ts';
import {
  calculateNonTickerMetrics,
  calculateNonTickerPeriodMetrics,
  DEFAULT_NON_TICKER_MOVEMENT_TYPES
} from '../utils/nonTickerFinance.ts';
import {
  applySavebackRounding,
  evaluateSavebackProgram
} from '../utils/savebackMonitor.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

function assertClose(actual: number, expected: number, message: string, tol = 0.01) {
  const ok = Math.abs(actual - expected) <= tol;
  if (ok) {
    console.log(`  ✅ ${message} (${actual})`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message} — expected ${expected}, got ${actual}`);
    failed++;
  }
}

const makeEntity = (overrides: Partial<NonTickerEntity> = {}): NonTickerEntity => ({
  id: 'ent-1',
  name: 'Conto Remunerato',
  category: 'SAVINGS_ACCOUNT',
  currency: 'EUR',
  createdAt: '2026-01-01T00:00:00Z',
  virtualCashConfig: {
    enabled: true,
    effectiveDate: '2026-01-01'
  },
  ...overrides
});

console.log('\n🧪 Test Suite: Virtual Cash Allocation (Salvadanai virtuali)\n');

// ============================================================================
// TEST 1: Scenario base (4.000€ saldo, 3.000€ emergenza, 440€ progetto, 20€ interessi -> libera 540€)
// ============================================================================
console.log('1. Scenario base e spesa con deficit');
{
  const ent = makeEntity();
  const movements: NonTickerMovement[] = [
    { id: 'm1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 4000 }
  ];
  const pots: CashPot[] = [
    {
      id: 'p-emerg',
      entityId: 'ent-1',
      name: 'Fondo emergenza',
      type: 'FIXED_RESERVE',
      currency: 'EUR',
      color: '#10b981',
      fixedReserveAmount: 3000,
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    },
    {
      id: 'p-proj',
      entityId: 'ent-1',
      name: 'Progetto futuro',
      type: 'PROJECT_POT',
      currency: 'EUR',
      color: '#0ea5e9',
      projectId: 'proj-vacanza',
      targetGoalAmount: 1500, // Unfunded goal must NOT subtract from free cash!
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    },
    {
      id: 'p-yield',
      entityId: 'ent-1',
      name: 'Interessi netti',
      type: 'YIELD_ACCUMULATOR',
      currency: 'EUR',
      color: '#6366f1',
      autoRules: { includeReturns: true },
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    }
  ];
  const events: CashAllocationEvent[] = [
    { id: 'ev1', entityId: 'ent-1', date: '2026-01-01', type: 'INITIAL_ALLOCATION', targetPotId: 'p-emerg', amount: 3000, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ev2', entityId: 'ent-1', date: '2026-01-01', type: 'INITIAL_ALLOCATION', targetPotId: 'p-proj', amount: 440, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'ev3', entityId: 'ent-1', date: '2026-01-01', type: 'INITIAL_ALLOCATION', targetPotId: 'p-yield', amount: 20, createdAt: '2026-01-01T00:00:00Z' }
  ];

  const sum1 = calculateEntityCashAllocation(ent, movements, pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(sum1.actualCashBalance, 4000, 'Saldo effettivo 4000€');
  assertClose(sum1.protectedCash, 3460, 'Liquidità protetta 3460€ (goal non finanziato escluso)');
  assertClose(sum1.freeCashRaw, 540, 'Liquidità libera contabile 540€');
  assertClose(sum1.spendableCash, 540, 'Liquidità spendibile 540€');
  assertClose(sum1.coverageDeficit, 0, 'Nessun deficit');
  assert(sum1.status === 'COVERED', 'Stato COVERED');
  assertClose(sum1.coverageRatio!, 1, 'Copertura 100%');

  // TEST 2: Spesa ordinaria di 600€ -> saldo 3400€, deficit 60€, riserve invariate a 3460€
  const mSpend: NonTickerMovement = {
    id: 'm2',
    entityId: 'ent-1',
    date: '2026-01-10',
    type: NonTickerMovementType.CARD_SPEND,
    amount: 600
  };
  const sum2 = calculateEntityCashAllocation(ent, [...movements, mSpend], pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(sum2.actualCashBalance, 3400, 'Dopo spesa 600€: saldo 3400€');
  assertClose(sum2.protectedCash, 3460, 'Riserve invariate a 3460€');
  assertClose(sum2.freeCashRaw, -60, 'Liquidità libera contabile -60€');
  assertClose(sum2.spendableCash, 0, 'Liquidità spendibile >= 0 (0€)');
  assertClose(sum2.coverageDeficit, 60, 'Deficit di copertura 60€');
  assert(sum2.status === 'DEFICIT', 'Stato DEFICIT');
  assertClose(sum2.coveredProtectedCash, 3400, 'Liquidità protetta coperta 3400€');
  assertClose(sum2.coverageRatio!, 3400 / 3460, 'Coverage ratio 3400/3460', 0.0001);
  // Without priorities, deficit is NOT arbitrarily assigned to any specific pot
  assert(sum2.pots.every(p => p.shortfall === null), 'Senza priorità, nessuno scoperto attribuito arbitrariamente');

  // TEST 3: Interessi netti +10€ (lordo 13.51, imposta 3.51, netto 10) -> accumulatore +10€
  const mInterest: NonTickerMovement = {
    id: 'm3',
    entityId: 'ent-1',
    date: '2026-01-31',
    type: NonTickerMovementType.RETURN,
    grossReturn: 13.51,
    taxAmount: 3.51,
    netReturn: 10,
    isReinvested: true
  };
  const sum3 = calculateEntityCashAllocation(ent, [...movements, mSpend, mInterest], pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  const yieldPotState = sum3.pots.find(p => p.pot.id === 'p-yield')!;
  assertClose(yieldPotState.amount, 30, 'Accumulatore rendimenti salito da 20€ a 30€');
  assertClose(sum3.actualCashBalance, 3410, 'Saldo effettivo salito a 3410€');
  assertClose(sum3.protectedCash, 3470, 'Liquidità protetta salita a 3470€');
  assertClose(sum3.coverageDeficit, 60, 'Deficit rimane 60€ (interesse interamente vincolato)');

  // TEST 4: Spesa dedicata al progetto (-100€) -> progetto scende da 440€ a 340€
  const mProjSpend: NonTickerMovement = {
    id: 'm4',
    entityId: 'ent-1',
    date: '2026-02-05',
    type: NonTickerMovementType.CARD_SPEND,
    amount: 100,
    potAllocations: [{ potId: 'p-proj', amount: 100 }]
  };
  const sum4 = calculateEntityCashAllocation(ent, [...movements, mSpend, mInterest, mProjSpend], pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  const projState = sum4.pots.find(p => p.pot.id === 'p-proj')!;
  assertClose(projState.amount, 340, 'Spesa dedicata riduce progetto da 440€ a 340€');
  assertClose(sum4.actualCashBalance, 3310, 'Saldo effettivo 3310€');
  assertClose(sum4.protectedCash, 3370, 'Liquidità protetta 3370€');
  assertClose(sum4.coverageDeficit, 60, 'Deficit invariato a 60€');

  // TEST 5: Riallocazione atomica Yield (30€) -> Fondo emergenza (3000€ -> 3030€) senza doppio conteggio!
  const reallocCheck = validateReallocation({
    sourcePotId: 'p-yield',
    targetPotId: 'p-emerg',
    amount: 30,
    summary: sum4
  });
  assert(reallocCheck.valid && !reallocCheck.willCreateDeficit, 'Riallocazione Yield->FixedReserve valida e senza aumento deficit');

  const overdrawCheck = validateReallocation({
    sourcePotId: 'p-yield',
    targetPotId: 'FREE_CASH',
    amount: 50,
    summary: sum4
  });
  assert(!overdrawCheck.valid, 'Bloccato prelievo da accumulatore superiore al saldo (50 > 30)');

  const evRealloc: CashAllocationEvent = {
    id: 'ev4',
    entityId: 'ent-1',
    date: '2026-02-10',
    type: 'REALLOCATE',
    sourcePotId: 'p-yield',
    targetPotId: 'p-emerg',
    amount: 30,
    createdAt: '2026-02-10T00:00:00Z'
  };
  const sum5 = calculateEntityCashAllocation(ent, [...movements, mSpend, mInterest, mProjSpend], pots, [...events, evRealloc], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(sum5.pots.find(p => p.pot.id === 'p-yield')!.amount, 0, 'Accumulatore dopo riallocazione: 0€');
  assertClose(sum5.pots.find(p => p.pot.id === 'p-emerg')!.amount, 3030, 'Fondo emergenza dopo riallocazione: 3030€');
  assertClose(sum5.protectedCash, 3370, 'Nessun doppio conteggio: protectedCash invariata a 3370€');
}

// ============================================================================
// TEST 6: Compatibilità entità & disabilitato di default
// ============================================================================
console.log('\n2. Compatibilità entità e retrocompatibilità DB legacy');
{
  assert(!isEntityCashAllocationCompatible(makeEntity({ category: 'PENSION_FUND' })).compatible, 'Fondo pensione incompatibile');
  assert(!isEntityCashAllocationCompatible(makeEntity({ category: 'COMPANY_TFR' })).compatible, 'TFR incompatibile');
  assert(!isEntityCashAllocationCompatible(makeEntity({ category: 'INSURANCE_POLICY' })).compatible, 'Polizza incompatibile');
  assert(!isEntityCashAllocationCompatible(makeEntity({ category: 'PRIVATE_INVESTMENT' })).compatible, 'Private investment incompatibile');
  assert(
    !isEntityCashAllocationCompatible(
      makeEntity({ category: 'SAVINGS_ACCOUNT' }),
      [{ id: 'u1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 100, units: 10 }]
    ).compatible,
    'Entità con quote (units > 0) incompatibile'
  );
  assert(isEntityCashAllocationCompatible(makeEntity({ category: 'SAVINGS_ACCOUNT' })).compatible, 'Conto remunerato compatibile');
  assert(
    isEntityCashAllocationCompatible(
      makeEntity({ category: 'SAVINGS_ACCOUNT' }),
      [
        { id: 'd1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
        { id: 'i1', entityId: 'ent-1', date: '2026-01-02', type: NonTickerMovementType.INVESTMENT, amount: 200, units: 2, unitPrice: 100 }
      ]
    ).compatible,
    'Conto liquidità con acquisto ETF (INVESTMENT con quote/prezzo) resta compatibile'
  );
  const balEtf = computeActualCashBalance(
    'ent-1',
    [
      { id: 'd1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
      { id: 'i1', entityId: 'ent-1', date: '2026-01-02', type: NonTickerMovementType.INVESTMENT, amount: 200, units: 2, unitPrice: 100 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assert(balEtf.isReliable && balEtf.actualCashBalance === 800, 'Acquisto ETF con quote non genera falso allarme WARNING_UNITS_DETECTED e saldo = 800€');

  // Legacy DB without cashPots / cashAllocationEvents / savebackPrograms
  const legacyDb: DBState = {
    accounts: [],
    portfolios: [],
    transactions: [],
    transfers: [],
    otherCosts: [],
    inflationIndices: [],
    priceCache: {},
    settings: { defaultCurrency: 'EUR', activeCurrencies: ['EUR'] }
  } as any;
  const normalized = normalizeCashAllocationState(legacyDb);
  assert(Array.isArray(normalized.cashPots) && normalized.cashPots.length === 0, 'normalizeCashAllocationState inizializza cashPots=[]');
  assert(Array.isArray(normalized.cashAllocationEvents) && normalized.cashAllocationEvents.length === 0, 'normalizeCashAllocationState inizializza cashAllocationEvents=[]');
  assert(Array.isArray(normalized.savebackPrograms) && normalized.savebackPrograms.length === 0, 'normalizeCashAllocationState inizializza savebackPrograms=[]');

  // Disabled entity returns DISABLED and 0 protected cash
  const disabledEnt = makeEntity({ virtualCashConfig: undefined });
  const sumDis = calculateEntityCashAllocation(
    disabledEnt,
    [{ id: 'm1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 }],
    [],
    []
  );
  assert(sumDis.status === 'DISABLED', 'Entità senza config ha stato DISABLED');
  assertClose(sumDis.protectedCash, 0, 'Entità disabilitata ha protectedCash=0');
  assertClose(sumDis.coverageRatio ?? -1, -1, 'ProtectedCash=0 -> coverageRatio è null');
}

// ============================================================================
// TEST 7: Deduplicazione reimport, movimenti multi-progetto ambigui, modifica/elimina
// ============================================================================
console.log('\n3. Deduplicazione, ambiguità multi-progetto e validazione allocazioni');
{
  const ent = makeEntity();
  const pots: CashPot[] = [
    {
      id: 'p1',
      entityId: 'ent-1',
      name: 'Auto',
      type: 'PROJECT_POT',
      currency: 'EUR',
      color: '#0ea5e9',
      projectId: 'prj-auto',
      autoRules: { projectId: 'prj-auto', mode: 'BOTH' },
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    },
    {
      id: 'p2',
      entityId: 'ent-1',
      name: 'Casa',
      type: 'PROJECT_POT',
      currency: 'EUR',
      color: '#10b981',
      projectId: 'prj-casa',
      autoRules: { projectId: 'prj-casa', mode: 'BOTH' },
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    }
  ];

  // Duplicate externalId movement must NOT double-allocate
  const mDup1: NonTickerMovement = {
    id: 'md1',
    entityId: 'ent-1',
    date: '2026-02-01',
    type: NonTickerMovementType.DEPOSIT,
    amount: 200,
    externalId: 'EXT-ABC-123',
    projectIds: ['prj-auto']
  };
  const mDup2: NonTickerMovement = {
    ...mDup1,
    id: 'md2'
  };
  const sumDup = calculateEntityCashAllocation(ent, [mDup1, mDup2], pots, [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(sumDup.pots.find(p => p.pot.id === 'p1')!.amount, 200, 'Re-import con stesso externalId non duplica allocazione automatica');

  // Multi-project ambiguous movement must NOT duplicate across both pots
  const mAmb: NonTickerMovement = {
    id: 'ma1',
    entityId: 'ent-1',
    date: '2026-02-02',
    type: NonTickerMovementType.DEPOSIT,
    amount: 300,
    projectIds: ['prj-auto', 'prj-casa']
  };
  const sumAmb = calculateEntityCashAllocation(ent, [mAmb], pots, [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assert(sumAmb.ambiguousMovements.length === 1, 'Movimento multi-progetto segnalato come ambiguo');
  assertClose(sumAmb.pots.find(p => p.pot.id === 'p1')!.amount, 0, 'Nessuna duplicazione su progetto 1');
  assertClose(sumAmb.pots.find(p => p.pot.id === 'p2')!.amount, 0, 'Nessuna duplicazione su progetto 2');

  // Manual split validation (valid percentage split & invalid over-allocation)
  const validPct = validateMovementPotAllocations(
    mAmb,
    [
      { potId: 'p1', percentage: 40 },
      { potId: 'p2', percentage: 60 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assert(validPct.valid && validPct.totalAllocated === 300, 'Ripartizione percentuale 40%/60% valida (300€)');

  const invalidOver = validateMovementPotAllocations(
    mAmb,
    [
      { potId: 'p1', amount: 200 },
      { potId: 'p2', amount: 150 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assert(!invalidOver.valid, 'Bloccata ripartizione superiore all\'importo del movimento (350 > 300)');

  // Applying manual split resolves ambiguity cleanly
  const mResolved: NonTickerMovement = {
    ...mAmb,
    potAllocations: [
      { potId: 'p1', amount: 120 },
      { potId: 'p2', amount: 180 }
    ]
  };
  const sumRes = calculateEntityCashAllocation(ent, [mResolved], pots, [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assert(sumRes.ambiguousMovements.length === 0, 'Con ripartizione manuale non è più ambiguo');
  assertClose(sumRes.pots.find(p => p.pot.id === 'p1')!.amount, 120, 'Allocazione manuale p1 = 120€');
  assertClose(sumRes.pots.find(p => p.pot.id === 'p2')!.amount, 180, 'Allocazione manuale p2 = 180€');

  // Historical return strictly before effectiveDate is NOT double-allocated
  const yieldPot: CashPot = {
    id: 'py1',
    entityId: 'ent-1',
    name: 'Interessi',
    type: 'YIELD_ACCUMULATOR',
    currency: 'EUR',
    color: '#6366f1',
    autoRules: { includeReturns: true },
    createdAt: '2026-03-01T00:00:00Z',
    effectiveDate: '2026-03-01',
    isArchived: false
  };
  const entLate = makeEntity({ virtualCashConfig: { enabled: true, effectiveDate: '2026-03-01' } });
  const oldReturn: NonTickerMovement = {
    id: 'mr-old',
    entityId: 'ent-1',
    date: '2026-01-15',
    type: NonTickerMovementType.RETURN,
    grossReturn: 50,
    taxAmount: 13,
    netReturn: 37,
    isReinvested: true
  };
  const newReturn: NonTickerMovement = {
    id: 'mr-new',
    entityId: 'ent-1',
    date: '2026-03-15',
    type: NonTickerMovementType.RETURN,
    grossReturn: 20,
    taxAmount: 5,
    netReturn: 15,
    isReinvested: true
  };
  const sumLate = calculateEntityCashAllocation(entLate, [oldReturn, newReturn], [yieldPot], [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(sumLate.pots[0].amount, 15, 'Rendimento storico pre-decorrenza ignorato dall\'accumulatore automatico');
}

// ============================================================================
// TEST 8: Timeline & date di decorrenza soglie
// ============================================================================
console.log('\n4. Timeline storica e date di decorrenza soglie');
{
  const ent = makeEntity({ virtualCashConfig: { enabled: true, effectiveDate: '2026-01-01' } });
  const pots: CashPot[] = [
    {
      id: 'pe',
      entityId: 'ent-1',
      name: 'Emergenza',
      type: 'FIXED_RESERVE',
      currency: 'EUR',
      color: '#10b981',
      fixedReserveAmount: 2000,
      createdAt: '2026-01-01T00:00:00Z',
      effectiveDate: '2026-01-01',
      isArchived: false
    }
  ];
  const events: CashAllocationEvent[] = [
    { id: 'e1', entityId: 'ent-1', date: '2026-01-01', type: 'INITIAL_ALLOCATION', targetPotId: 'pe', amount: 1000, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'e2', entityId: 'ent-1', date: '2026-02-01', type: 'TARGET_ADJUSTMENT', targetPotId: 'pe', amount: 2000, createdAt: '2026-02-01T00:00:00Z' }
  ];
  const movements: NonTickerMovement[] = [
    { id: 'm1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1500 },
    { id: 'm2', entityId: 'ent-1', date: '2026-02-15', type: NonTickerMovementType.DEPOSIT, amount: 600 }
  ];
  const tl = buildCashAllocationTimeline(ent, movements, pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES, '2026-01-01', '2026-02-20');
  const jan = tl.points.find(p => p.date === '2026-01-01')!;
  const feb1 = tl.points.find(p => p.date === '2026-02-01')!;
  const feb15 = tl.points.find(p => p.date === '2026-02-15')!;
  assertClose(jan.protectedCash, 1000, 'Al 01/01 soglia storica è 1000€ (non 2000€ retroattiva)');
  assertClose(feb1.coverageDeficit, 500, 'Al 01/02 aumento soglia a 2000€ genera deficit di 500€');
  assertClose(feb15.coverageDeficit, 0, 'Al 15/02 versamento di 600€ colma il deficit');
  assert(tl.deficitPeriods.length === 1 && tl.deficitPeriods[0].startDate === '2026-02-01', 'Periodo di deficit tracciato dal 01/02');
}

// ============================================================================
// TEST 9: Non-compensazione cross-entity & priorità opzionali
// ============================================================================
console.log('\n5. Mancata compensazione tra entità e priorità opzionali');
{
  const entA = makeEntity({ id: 'a', name: 'Conto A' });
  const entB = makeEntity({ id: 'b', name: 'Conto B' });
  const pots: CashPot[] = [
    { id: 'pa', entityId: 'a', name: 'Riserva A', type: 'FIXED_RESERVE', currency: 'EUR', color: '#10b981', fixedReserveAmount: 1000, createdAt: '', effectiveDate: '2026-01-01', isArchived: false },
    { id: 'pb', entityId: 'b', name: 'Riserva B', type: 'FIXED_RESERVE', currency: 'EUR', color: '#0ea5e9', fixedReserveAmount: 500, createdAt: '', effectiveDate: '2026-01-01', isArchived: false }
  ];
  const movements: NonTickerMovement[] = [
    { id: 'ma', entityId: 'a', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 800 }, // Deficit 200€
    { id: 'mb', entityId: 'b', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1500 } // Free 1000€
  ];
  const agg = calculateAggregateCashAllocation([entA, entB], movements, pots, [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(agg.totalSpendableCash, 1000, 'Spendibile aggregato = 1000€ (non ridotto del deficit di A)');
  assertClose(agg.totalCoverageDeficit, 200, 'Deficit aggregato = 200€ (NON compensato dalla libera di B!)');
  assert(agg.hasAnyCrossEntityOffsetRisk, 'Segnalato rischio compensazione cross-entity');
}

// ============================================================================
// TEST 10: Riconciliazione VALUATION, tasse, rimborsi, saldi negativi & Saveback reinvestito
// ============================================================================
console.log('\n6. Rilevazioni saldo, tasse/commissioni, Saveback reinvestito e Monitor Saveback');
{
  // Same-day flow + VALUATION must NOT double-count
  const bal = computeActualCashBalance(
    'ent-1',
    [
      { id: 'v1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
      { id: 'v2', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.VALUATION, valuation: 1000 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assertClose(bal.actualCashBalance, 1000, 'Stesso giorno DEPOSIT + VALUATION senza doppio conteggio');
  assert(bal.isReliable, 'Saldo riconciliato OK');

  // Valuation diff triggers warning
  const balDiff = computeActualCashBalance(
    'ent-1',
    [
      { id: 'v1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
      { id: 'v2', entityId: 'ent-1', date: '2026-01-05', type: NonTickerMovementType.VALUATION, valuation: 950 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assert(balDiff.reconciliationStatus === 'WARNING_VALUATION_DIFF' && !balDiff.isReliable, 'Discrepanza tra flussi e VALUATION rilevata');

  // Negative balance triggers WARNING_NEGATIVE
  const balNeg = computeActualCashBalance(
    'ent-1',
    [{ id: 'v1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.CARD_SPEND, amount: 250 }],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES
  );
  assert(balNeg.reconciliationStatus === 'WARNING_NEGATIVE' && !balNeg.isReliable, 'Saldo negativo segnalato');

  // Reinvested Saveback must NOT increase spendable cash
  const sbProg: SavebackProgramConfig = {
    id: 'sb-1',
    entityId: 'ent-1',
    name: 'Cashback 1%',
    isActive: true,
    activeFrom: '2026-01-01',
    eligibleMovementTypes: [NonTickerMovementType.CARD_SPEND],
    ratePct: 1,
    capPerPeriod: 15,
    periodicity: 'MONTHLY',
    roundingRule: 'FLOOR_CENT',
    rewardMovementTypes: [NonTickerMovementType.CASHBACK],
    destination: 'REINVESTED_PORTFOLIO',
    excludedNoteKeywords: ['ricarica'],
    createdAt: '2026-01-01T00:00:00Z'
  };
  const mCb: NonTickerMovement = {
    id: 'cb1',
    entityId: 'ent-1',
    date: '2026-02-01',
    type: NonTickerMovementType.CASHBACK,
    amount: 15
  };
  assert(isReinvestedSavebackMovement(mCb, [sbProg]), 'Saveback con destinazione REINVESTED_PORTFOLIO riconosciuto come reinvestito');

  const balCb = computeActualCashBalance(
    'ent-1',
    [
      { id: 'd1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 2000 },
      { id: 'c1', entityId: 'ent-1', date: '2026-01-10', type: NonTickerMovementType.CARD_SPEND, amount: 1600 },
      { id: 'c2', entityId: 'ent-1', date: '2026-01-12', type: NonTickerMovementType.CARD_SPEND, amount: 100, notes: 'Ricarica carta' },
      mCb
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    undefined,
    [sbProg]
  );
  assertClose(balCb.actualCashBalance, 300, 'Saveback reinvestito escluso dal saldo spendibile (2000-1600-100 = 300)');
  assertClose(balCb.reinvestedSavebackExcluded, 15, 'Tracciato importo Saveback escluso (15€)');

  // Saveback Monitor evaluation
  assertClose(applySavebackRounding(12.349, 'FLOOR_CENT'), 12.34, 'Arrotondamento FLOOR_CENT');
  const sbReport = evaluateSavebackProgram(
    sbProg,
    [
      { id: 'c1', entityId: 'ent-1', date: '2026-01-10', type: NonTickerMovementType.CARD_SPEND, amount: 1600 },
      { id: 'c2', entityId: 'ent-1', date: '2026-01-12', type: NonTickerMovementType.CARD_SPEND, amount: 100, notes: 'Ricarica carta' },
      { id: 'r1', entityId: 'ent-1', date: '2026-01-15', type: NonTickerMovementType.DEPOSIT, amount: 200, notes: 'Rimborso negozio' },
      { id: 'cb-jan', entityId: 'ent-1', date: '2026-01-31', type: NonTickerMovementType.CASHBACK, amount: 14 }
    ],
    [],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-01-31'
  );
  const janRep = sbReport.periods.find(p => p.periodKey === '2026-01')!;
  assertClose(janRep.eligibleSpend, 1400, 'Spesa idonea al netto di esclusione (100€) e rimborso (200€) = 1400€');
  assertClose(janRep.estimatedBenefit, 14, 'Beneficio stimato 1% di 1400€ = 14€');
  assertClose(janRep.confirmedBenefit, 14, 'Beneficio confermato 14€');
  assertClose(janRep.remainingCap, 1, 'Residuo rispetto al massimale di 15€ = 1€');
}

// ============================================================================
// TEST 11: Non-regressione assoluta su nonTickerFinance (TWRR, MWRR, investito, valore, netGain)
// ============================================================================
console.log('\n7. Non-regressione assoluta su TWRR, MWRR, Capitale versato e Valore');
{
  const movsBase: NonTickerMovement[] = [
    { id: 'n1', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 4000 },
    { id: 'n2', entityId: 'ent-1', date: '2026-01-15', type: NonTickerMovementType.CARD_SPEND, amount: 600 },
    { id: 'n3', entityId: 'ent-1', date: '2026-01-20', type: NonTickerMovementType.STAMP_DUTY_CASH, amount: 10 },
    { id: 'n4', entityId: 'ent-1', date: '2026-01-31', type: NonTickerMovementType.RETURN, grossReturn: 13.51, taxAmount: 3.51, netReturn: 10, isReinvested: true }
  ];
  const movsWithPots: NonTickerMovement[] = movsBase.map(m =>
    m.id === 'n2' ? { ...m, potAllocations: [{ potId: 'p1', amount: 200 }] } : m
  );

  const ent = makeEntity();
  const mBase = calculateNonTickerMetrics('ent-1', [ent], movsBase, 'EUR', DEFAULT_NON_TICKER_MOVEMENT_TYPES, true);
  const mPots = calculateNonTickerMetrics('ent-1', [ent], movsWithPots, 'EUR', DEFAULT_NON_TICKER_MOVEMENT_TYPES, true);
  assertClose(mBase.netInvested, mPots.netInvested, 'netInvested invariato con potAllocations', 0);
  assertClose(mBase.currentValue, mPots.currentValue, 'currentValue invariato con potAllocations', 0);
  assertClose(mBase.netGain, mPots.netGain, 'netGain invariato con potAllocations', 0);
  assertClose(mBase.twrrAnnualized ?? -999, mPots.twrrAnnualized ?? -999, 'TWRR annualizzato invariato con potAllocations', 0);
  assertClose(mBase.mwrrAnnualized ?? -999, mPots.mwrrAnnualized ?? -999, 'MWRR annualizzato invariato con potAllocations', 0);

  const pBase = calculateNonTickerPeriodMetrics(mBase, movsBase, '2026-01-01', '2026-01-31', 'TEST', true, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  const pPots = calculateNonTickerPeriodMetrics(mPots, movsWithPots, '2026-01-01', '2026-01-31', 'TEST', true, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(pBase.twrr.cumulative ?? -999, pPots.twrr.cumulative ?? -999, 'TWRR periodale invariato', 0);
  assertClose(pBase.mwrr.cumulative ?? -999, pPots.mwrr.cumulative ?? -999, 'MWRR periodale invariato', 0);

  // Independence from includeCommissions toggle on actualCashBalance
  const balCash = computeActualCashBalance('ent-1', movsBase, DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assertClose(balCash.actualCashBalance, 3400, 'actualCashBalance indipendente dal toggle includeCommissions (4000-600-10+10 = 3400)');
}

// ============================================================================
// TEST 12: Storico allocazioni virtuali unificato (eventi + movimenti derivati)
// ============================================================================
console.log('\n8. Storico allocazioni virtuali unificato (eventi + movimenti derivati)');
{
  const ent = makeEntity({
    virtualCashConfig: {
      enabled: true,
      effectiveDate: '2026-01-01',
      autoAllocateYieldsToPotId: 'p-yield'
    }
  });

  const pots: CashPot[] = [
    {
      id: 'p-emerg',
      entityId: 'ent-1',
      name: 'Fondo emergenza',
      type: 'FIXED_RESERVE',
      currency: 'EUR',
      color: '#10b981',
      fixedReserveAmount: 1000,
      createdAt: '2026-01-01T08:00:00Z',
      effectiveDate: '2026-01-01'
    },
    {
      id: 'p-proj',
      entityId: 'ent-1',
      name: 'Viaggio',
      type: 'PROJECT_POT',
      currency: 'EUR',
      color: '#0ea5e9',
      projectId: 'proj-trip',
      autoRules: { projectId: 'proj-trip', mode: 'BOTH' },
      createdAt: '2026-01-01T08:00:00Z',
      effectiveDate: '2026-01-01'
    },
    {
      id: 'p-yield',
      entityId: 'ent-1',
      name: 'Interessi netti',
      type: 'YIELD_ACCUMULATOR',
      currency: 'EUR',
      color: '#6366f1',
      autoRules: { includeReturns: true },
      createdAt: '2026-01-01T08:00:00Z',
      effectiveDate: '2026-01-01'
    }
  ];

  const movements: NonTickerMovement[] = [
    { id: 'hm-dep', entityId: 'ent-1', date: '2026-01-01', type: NonTickerMovementType.DEPOSIT, amount: 2000 },
    { id: 'hm-ret', entityId: 'ent-1', date: '2026-01-31', type: NonTickerMovementType.RETURN, grossReturn: 13.51, taxAmount: 3.51, netReturn: 10, isReinvested: true, notes: 'Interessi gennaio' },
    { id: 'hm-proj-in', entityId: 'ent-1', date: '2026-02-05', type: NonTickerMovementType.DEPOSIT, amount: 200, projectIds: ['proj-trip'], notes: 'Accantonamento viaggio' },
    { id: 'hm-manual', entityId: 'ent-1', date: '2026-02-10', type: NonTickerMovementType.CARD_SPEND, amount: 50, potAllocations: [{ potId: 'p-proj', amount: 50 }], notes: 'Caparra hotel' },
    { id: 'hm-explicit', entityId: 'ent-1', date: '2026-02-12', type: NonTickerMovementType.DEPOSIT, amount: 75, notes: 'Movimento già con evento' }
  ];

  const events: CashAllocationEvent[] = [
    { id: 'hev-1', entityId: 'ent-1', date: '2026-01-01', type: 'INITIAL_ALLOCATION', amount: 1000, sourcePotId: 'FREE_CASH', targetPotId: 'p-emerg', createdAt: '2026-01-01T08:00:00Z' },
    { id: 'hev-2', entityId: 'ent-1', date: '2026-01-15', type: 'TARGET_ADJUSTMENT', amount: 1200, targetPotId: 'p-emerg', notes: 'Aumento soglia', createdAt: '2026-01-15T10:00:00Z' },
    { id: 'hev-3', entityId: 'ent-1', date: '2026-02-01', type: 'REALLOCATE', amount: 10, sourcePotId: 'p-yield', targetPotId: 'p-emerg', notes: 'Interessi a emergenza', createdAt: '2026-02-01T09:00:00Z' },
    { id: 'hev-4', entityId: 'ent-1', date: '2026-02-01', type: 'REALLOCATE', amount: 25, sourcePotId: 'FREE_CASH', targetPotId: 'p-proj', notes: 'Seconda riallocazione stesso giorno', createdAt: '2026-02-01T11:00:00Z' },
    { id: 'hev-5', entityId: 'ent-1', date: '2026-02-12', type: 'MOVEMENT_ALLOCATION', amount: 75, sourcePotId: 'FREE_CASH', targetPotId: 'p-proj', movementId: 'hm-explicit', createdAt: '2026-02-12T12:00:00Z' }
  ];

  const summary = calculateEntityCashAllocation(ent, movements, pots, events, DEFAULT_NON_TICKER_MOVEMENT_TYPES);

  const allEntries = buildEntityAllocationHistoryEntries({
    entityId: 'ent-1',
    events,
    movements,
    summary,
    filterPotId: 'ALL',
    originFilter: 'ALL'
  });

  // 5 persisted events + 3 derived movements (hm-ret, hm-proj-in, hm-manual); hm-explicit must NOT duplicate
  assert(allEntries.length === 8, `Storico unificato contiene 8 righe totali (5 eventi + 3 da movimenti), ottenute ${allEntries.length}`);
  assert(allEntries.filter(e => e.origin === 'EVENT').length === 5, 'Tutti e 5 gli eventi persistiti sono presenti (incluse entrambe le riallocazioni)');
  assert(allEntries.filter(e => e.origin === 'AUTO_YIELD').length === 1, 'Rendimento automatico AUTO_YIELD incluso');
  assert(allEntries.filter(e => e.origin === 'AUTO_PROJECT').length === 1, 'Movimento progetto AUTO_PROJECT incluso');
  assert(allEntries.filter(e => e.origin === 'MANUAL').length === 1, 'Ripartizione manuale movimento inclusa');
  assert(allEntries.filter(e => e.movementId === 'hm-explicit').length === 1, 'Nessuna duplicazione per movimento già collegato a evento esplicito');
  assert(allEntries.filter(e => e.isDerivedFromMovement).every(e => !e.deletable), 'Righe derivate da movimenti non sono eliminabili dallo storico eventi');

  // Verify chronological descending order + createdAt tie-breaker on 2026-02-01
  const feb1Entries = allEntries.filter(e => e.date === '2026-02-01');
  assert(feb1Entries.length === 2 && feb1Entries[0].eventId === 'hev-4' && feb1Entries[1].eventId === 'hev-3', 'Ordinamento deterministico per data e createdAt (riallocazioni dello stesso giorno)');

  // Origin filters
  const onlyEvents = buildEntityAllocationHistoryEntries({ entityId: 'ent-1', events, movements, summary, originFilter: 'EVENTS' });
  const onlyMovements = buildEntityAllocationHistoryEntries({ entityId: 'ent-1', events, movements, summary, originFilter: 'MOVEMENTS' });
  assert(onlyEvents.length === 5, 'Filtro origine EVENTS restituisce esattamente 5 eventi');
  assert(onlyMovements.length === 3, 'Filtro origine MOVEMENTS restituisce esattamente 3 righe derivate');

  // Single pot filter & signed delta on REALLOCATE
  const yieldEntries = buildEntityAllocationHistoryEntries({ entityId: 'ent-1', events, movements, summary, filterPotId: 'p-yield' });
  assert(yieldEntries.length === 2, 'Filtro p-yield include sia AUTO_YIELD che REALLOCATE in uscita');
  const reallocOut = yieldEntries.find(e => e.eventId === 'hev-3');
  assertClose(reallocOut?.signedDelta ?? 0, -10, 'Riallocazione filtrata sul comparto sorgente ha signedDelta negativo (-10)');
  const yieldIn = yieldEntries.find(e => e.origin === 'AUTO_YIELD');
  assertClose(yieldIn?.signedDelta ?? 0, 10, 'AUTO_YIELD ha signedDelta positivo (+10)');

  // FREE_CASH filter must not falsely pull in AUTO_YIELD credits
  const freeCashEntries = buildEntityAllocationHistoryEntries({ entityId: 'ent-1', events, movements, summary, filterPotId: 'FREE_CASH' });
  assert(freeCashEntries.every(e => e.origin !== 'AUTO_YIELD'), 'Filtro FREE_CASH esclude accrediti diretti AUTO_YIELD');
}

// ============================================================================
// TEST 13: Ordinamento personalizzato dei salvadanai (displayOrder)
// ============================================================================
console.log('\n9. Ordinamento personalizzato dei salvadanai (displayOrder)');
{
  const pA: CashPot = { id: 'p-a', entityId: 'ent-1', name: 'A', type: 'FIXED_RESERVE', currency: 'EUR', color: '#10b981', fixedReserveAmount: 100, createdAt: '2026-01-01T00:00:00Z', effectiveDate: '2026-01-01' };
  const pB: CashPot = { id: 'p-b', entityId: 'ent-1', name: 'B', type: 'PROJECT_POT', currency: 'EUR', color: '#0ea5e9', createdAt: '2026-01-02T00:00:00Z', effectiveDate: '2026-01-01' };
  const pC: CashPot = { id: 'p-c', entityId: 'ent-1', name: 'C', type: 'YIELD_ACCUMULATOR', currency: 'EUR', color: '#6366f1', createdAt: '2026-01-03T00:00:00Z', effectiveDate: '2026-01-01' };
  const pOther: CashPot = { id: 'p-other', entityId: 'ent-2', name: 'Altro conto', type: 'PROJECT_POT', currency: 'EUR', color: '#f59e0b', displayOrder: 7, createdAt: '2026-01-01T00:00:00Z', effectiveDate: '2026-01-01' };

  const initial = [pA, pB, pC, pOther];
  const reordered = reorderEntityCashPots(initial, 'ent-1', ['p-c', 'p-a', 'p-b']);
  const sortedEnt1 = sortCashPots(reordered.filter(p => p.entityId === 'ent-1'));

  assert(
    sortedEnt1.map(p => p.id).join(',') === 'p-c,p-a,p-b',
    'reorderEntityCashPots + sortCashPots applicano l\'ordine scelto (C, A, B)'
  );
  assert(
    reordered.find(p => p.id === 'p-other')?.displayOrder === 7,
    'I salvadanai di altre entità non vengono modificati durante il riordino'
  );

  const ent = makeEntity();
  const sum = calculateEntityCashAllocation(ent, [], reordered, [], DEFAULT_NON_TICKER_MOVEMENT_TYPES);
  assert(
    sum.pots.map(ps => ps.pot.id).join(',') === 'p-c,p-a,p-b',
    'calculateEntityCashAllocation restituisce summary.pots nell\'ordine personalizzato'
  );

  // Backward compatibility: pots without displayOrder keep original order after ordered ones
  const mixed = sortCashPots([
    { ...pA, displayOrder: undefined },
    { ...pB, displayOrder: undefined },
    { ...pC, displayOrder: 0 }
  ]);
  assert(
    mixed.map(p => p.id).join(',') === 'p-c,p-a,p-b',
    'I salvadanai con displayOrder precedono quelli legacy senza ordine esplicito'
  );
}

// ============================================================================
// TEST 14: Saveback Monitor avanzato (fine programma, causale, mese successivo, ETF)
// ============================================================================
console.log('\n10. Saveback Monitor avanzato (activeTo, causale, NEXT_PERIOD, ETF)');
{
  const prog: SavebackProgramConfig = {
    id: 'sb-adv',
    entityId: 'ent-1',
    name: 'Saveback Carta 1%',
    ratePct: 1,
    capPerPeriod: 15,
    periodicity: 'MONTHLY',
    eligibleMovementTypes: [NonTickerMovementType.CARD_SPEND],
    rewardMovementTypes: [NonTickerMovementType.CASHBACK],
    rewardNoteKeywords: ['saveback'],
    payoutTiming: 'NEXT_PERIOD',
    payoutDayStart: 2,
    roundingRule: 'FLOOR_CENT',
    destination: 'REINVESTED_PORTFOLIO',
    reconciledPortfolioId: 'pf-tr',
    reconciledSymbol: 'VWCE.MI',
    activeFrom: '2026-04-01',
    activeTo: '2026-05-31',
    isActive: true,
    createdAt: '2026-04-01T00:00:00Z'
  };

  const movs: NonTickerMovement[] = [
    { id: 'sb-m1', entityId: 'ent-1', date: '2026-04-10', type: NonTickerMovementType.CARD_SPEND, amount: 1240, notes: 'Spesa aprile' },
    // Unrelated cashback WITHOUT keyword "saveback" -> must be ignored
    { id: 'sb-m2', entityId: 'ent-1', date: '2026-05-03', type: NonTickerMovementType.CASHBACK, amount: 5, notes: 'Bonus promo diversa' },
    // Real April saveback credited on May 4 (first business day >= 2)
    { id: 'sb-m3', entityId: 'ent-1', date: '2026-05-04', type: NonTickerMovementType.CASHBACK, amount: 12.4, notes: 'Saveback aprile 2026' },
    // May spending (open period)
    { id: 'sb-m4', entityId: 'ent-1', date: '2026-05-12', type: NonTickerMovementType.CARD_SPEND, amount: 500, notes: 'Spesa maggio' },
    // Spending AFTER activeTo -> must be ignored
    { id: 'sb-m5', entityId: 'ent-1', date: '2026-06-10', type: NonTickerMovementType.CARD_SPEND, amount: 300, notes: 'Spesa giugno fuori validità' },
    // May saveback credited on June 2 (after activeTo, inside payout window!)
    { id: 'sb-m6', entityId: 'ent-1', date: '2026-06-02', type: NonTickerMovementType.CASHBACK, amount: 5, notes: 'Saveback maggio 2026' }
  ];

  const brokerTxs = [
    // Unrelated ticker buy in May -> must NOT match VWCE.MI
    { id: 'tx-other', portfolioId: 'pf-tr', date: '2026-05-04', type: 'BUY' as any, symbol: 'EXSA.DE', qty: 1, price: 12.4, commission: 0, currency: 'EUR', notes: '' },
    // Regular monthly PAC buy of VWCE.MI in May
    { id: 'tx-pac', portfolioId: 'pf-tr', date: '2026-05-02', type: 'BUY' as any, symbol: 'VWCE.MI', qty: 2, price: 100, commission: 0, currency: 'EUR', notes: '' },
    // Exact Saveback reinvestment buy of VWCE.MI on May 4
    { id: 'tx-sb', portfolioId: 'pf-tr', date: '2026-05-04', type: 'BUY' as any, symbol: 'VWCE.MI', qty: 0.1, price: 124, commission: 0, currency: 'EUR', notes: '' }
  ];
  const txSnapshotBefore = JSON.stringify(brokerTxs);

  // Evaluated on May 20, 2026 (June payout for May hasn't arrived yet in real time? Actually sb-m6 is dated June 2 so let's evaluate with refDate 2026-05-20 and check April specifically)
  const report = evaluateSavebackProgram(prog, movs, brokerTxs, DEFAULT_NON_TICKER_MOVEMENT_TYPES, '2026-05-20');
  assert(report.periods.every(p => p.periodKey <= '2026-05'), 'Nessun periodo vuoto creato oltre activeTo (2026-05)');

  const apr = report.periods.find(p => p.periodKey === '2026-04')!;
  assertClose(apr.eligibleSpend, 1240, 'Spesa idonea aprile = 1240€');
  assertClose(apr.estimatedBenefit, 12.4, 'Stimato aprile = 12.40€');
  assertClose(apr.confirmedBenefit, 12.4, 'Confermato aprile = 12.40€ (Saveback del 04/05 attribuito ad aprile; bonus promo escluso)');
  assert(apr.confirmedDates.length === 1 && apr.confirmedDates[0] === '2026-05-04', 'Data accredito aprile tracciata = 2026-05-04');
  assert(apr.reconciliationStatus === 'MATCH_EXACT', 'Riconciliazione aprile = MATCH_EXACT su VWCE.MI');
  assertClose(apr.reconciledBrokerAmount ?? 0, 12.4, 'Importo riconciliato esatto = 12.40€ (distinto dal PAC di 200€)');
  assert(apr.reconciledTxDate === '2026-05-04', 'Data acquisto ETF riconciliato = 2026-05-04');

  const may = report.periods.find(p => p.periodKey === '2026-05')!;
  assertClose(may.eligibleSpend, 500, 'Spesa idonea maggio = 500€ (spesa giugno dopo activeTo esclusa)');
  assertClose(may.confirmedBenefit, 5, 'Accredito giugno 02/06 per maggio catturato nonostante activeTo = 2026-05-31');

  // Verify WAITING_PAYOUT when payout hasn't arrived yet
  const reportPending = evaluateSavebackProgram(
    prog,
    movs.filter(m => m.id !== 'sb-m6'),
    brokerTxs,
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-05-20'
  );
  const mayPending = reportPending.periods.find(p => p.periodKey === '2026-05')!;
  assert(mayPending.reconciliationStatus === 'WAITING_PAYOUT', 'Periodo aperto senza accredito ancora arrivato mostra WAITING_PAYOUT');

  // Verify isReinvestedSavebackMovement respects activeTo + NEXT_PERIOD grace + rewardNoteKeywords
  assert(
    isReinvestedSavebackMovement(movs[2], [prog]) === true,
    'Saveback maggio con keyword "saveback" riconosciuto come reinvestito'
  );
  assert(
    isReinvestedSavebackMovement(movs[1], [prog]) === false,
    'Cashback senza keyword "saveback" non viene marcato come reinvestito dal programma'
  );
  assert(
    isReinvestedSavebackMovement(
      { id: 'sb-late', entityId: 'ent-1', date: '2026-07-05', type: NonTickerMovementType.CASHBACK, amount: 5, notes: 'Saveback tardivo' },
      [prog]
    ) === false,
    'Cashback oltre la finestra di accredito successiva ad activeTo non viene intercettato'
  );

  // Strict read-only guarantee
  assert(JSON.stringify(brokerTxs) === txSnapshotBefore, 'Transazioni broker assolutamente invariate (sola lettura)');
}

// ============================================================================
// TEST 15: Transizione tra due programmi Saveback consecutivi + troncamento totale periodo
// ============================================================================
console.log('\n11. Transizione programmi Saveback consecutivi (activeFrom/activeTo) & troncamento totale periodo');
{
  const progVagf: SavebackProgramConfig = {
    id: 'sb-vagf',
    entityId: 'ent-tr',
    name: 's1',
    ratePct: 1,
    capPerPeriod: 15,
    periodicity: 'MONTHLY',
    eligibleMovementTypes: [NonTickerMovementType.CARD_SPEND],
    rewardMovementTypes: [NonTickerMovementType.CASHBACK],
    rewardNoteKeywords: [],
    payoutTiming: 'NEXT_PERIOD',
    payoutDayStart: 2,
    roundingRule: 'NONE',
    excludedNoteKeywords: [],
    destination: 'REINVESTED_PORTFOLIO',
    reconciledPortfolioId: 'port-tr',
    reconciledSymbol: 'VAGF.DE',
    activeFrom: '2026-08-01',
    activeTo: '2026-08-31',
    isActive: true,
    createdAt: '2026-08-01T00:00:00Z'
  };

  const progVwce: SavebackProgramConfig = {
    id: 'sb-vwce',
    entityId: 'ent-tr',
    name: 's1',
    ratePct: 1,
    capPerPeriod: 15,
    periodicity: 'MONTHLY',
    eligibleMovementTypes: [NonTickerMovementType.CARD_SPEND],
    rewardMovementTypes: [NonTickerMovementType.CASHBACK],
    rewardNoteKeywords: [],
    payoutTiming: 'NEXT_PERIOD',
    payoutDayStart: 2,
    roundingRule: 'NONE',
    excludedNoteKeywords: [],
    destination: 'REINVESTED_PORTFOLIO',
    reconciledPortfolioId: 'port-tr',
    reconciledSymbol: 'VWCE.DE',
    activeFrom: '2026-09-01',
    isActive: true,
    createdAt: '2026-09-01T00:00:00Z'
  };

  const movs: NonTickerMovement[] = [
    // August: 1499.59 -> 14.9959 -> truncated 14.99
    { id: 'm-aug-1', entityId: 'ent-tr', date: '2026-08-20', type: NonTickerMovementType.CARD_SPEND, amount: 1470.90 },
    { id: 'm-aug-2', entityId: 'ent-tr', date: '2026-08-25', type: NonTickerMovementType.CARD_SPEND, amount: 28.69 },
    // August reward credited on 2026-09-01
    { id: 'm-cb-aug', entityId: 'ent-tr', date: '2026-09-01', type: NonTickerMovementType.CASHBACK, amount: 14.99 },
    // September: 1544.80 -> capped 15.00
    { id: 'm-sep-1', entityId: 'ent-tr', date: '2026-09-15', type: NonTickerMovementType.CARD_SPEND, amount: 1544.80 },
    // September reward credited on 2026-10-01
    { id: 'm-cb-sep', entityId: 'ent-tr', date: '2026-10-01', type: NonTickerMovementType.CASHBACK, amount: 15.00 },
    // October: 1489.78 -> 14.8978 -> truncated 14.89
    { id: 'm-oct-1', entityId: 'ent-tr', date: '2026-10-10', type: NonTickerMovementType.CARD_SPEND, amount: 1461.09 },
    { id: 'm-oct-2', entityId: 'ent-tr', date: '2026-10-20', type: NonTickerMovementType.CARD_SPEND, amount: 28.69 },
    // October reward credited on 2026-11-01
    { id: 'm-cb-oct', entityId: 'ent-tr', date: '2026-11-01', type: NonTickerMovementType.CASHBACK, amount: 14.89 }
  ];

  const brokerTxs = [
    { id: 't-vagf', portfolioId: 'port-tr', date: '2026-09-02', type: 'BUY' as any, symbol: 'VAGF.DE', qty: 0.640461, price: 23.41, commission: 0, currency: 'EUR', notes: 'Saveback 08/2026' },
    { id: 't-vwce-sep-sb', portfolioId: 'port-tr', date: '2026-10-02', type: 'BUY' as any, symbol: 'VWCE.DE', qty: 0.087422, price: 171.58, commission: 0, currency: 'EUR', notes: 'Saveback 09/2026' },
    { id: 't-vwce-sep-pac', portfolioId: 'port-tr', date: '2026-10-16', type: 'BUY' as any, symbol: 'VWCE.DE', qty: 3.277046, price: 170.8856, commission: 0, currency: 'EUR', notes: '' },
    { id: 't-vwce-oct-sb', portfolioId: 'port-tr', date: '2026-11-02', type: 'BUY' as any, symbol: 'VWCE.DE', qty: 0.087701, price: 169.78, commission: 0, currency: 'EUR', notes: 'Saveback 10/2026' }
  ];

  const repVagf = evaluateSavebackProgram(progVagf, movs, brokerTxs, DEFAULT_NON_TICKER_MOVEMENT_TYPES, '2026-12-21');
  const aug = repVagf.periods.find(p => p.periodKey === '2026-08')!;
  assertClose(aug.estimatedBenefit, 14.99, 'Agosto (NONE/tronc. periodo): 1499.59 × 1% = 14.99€ (non 15.00€)');
  assertClose(aug.confirmedBenefit, 14.99, 'Agosto confermato = 14.99€');
  assert(aug.reconciliationStatus === 'MATCH_EXACT', 'Agosto riconciliato MATCH_EXACT su VAGF.DE');

  const repVwce = evaluateSavebackProgram(progVwce, movs, brokerTxs, DEFAULT_NON_TICKER_MOVEMENT_TYPES, '2026-12-21');
  const sep = repVwce.periods.find(p => p.periodKey === '2026-09')!;
  assertClose(sep.confirmedBenefit, 15.00, 'Settembre confermato = 15.00€ (esclude il Saveback di agosto accreditato il 01/09)');
  assert(sep.reconciliationStatus === 'MATCH_EXACT', 'Settembre riconciliato MATCH_EXACT su VWCE.DE (non MATCH_COVERED)');
  assertClose(sep.reconciledBrokerAmount ?? 0, 15.00, 'Settembre importo riconciliato = 15.00€');
  assert(sep.reconciledTxDate === '2026-10-02', 'Settembre data acquisto riconciliato = 2026-10-02');

  const oct = repVwce.periods.find(p => p.periodKey === '2026-10')!;
  assertClose(oct.estimatedBenefit, 14.89, 'Ottobre (NONE/tronc. periodo): 1489.78 × 1% = 14.89€ (non 14.90€)');
  assertClose(oct.confirmedBenefit, 14.89, 'Ottobre confermato = 14.89€');
  assert(oct.reconciliationStatus === 'MATCH_EXACT', 'Ottobre riconciliato MATCH_EXACT su VWCE.DE');

  // Verify FLOOR_CENT with PER_PERIOD matches 14.89 while PER_TX truncates each transaction
  const repFloorPeriod = evaluateSavebackProgram(
    { ...progVwce, roundingRule: 'FLOOR_CENT', roundingScope: 'PER_PERIOD' },
    movs,
    brokerTxs,
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-12-21'
  );
  assertClose(
    repFloorPeriod.periods.find(p => p.periodKey === '2026-10')!.estimatedBenefit,
    14.89,
    'Ottobre (FLOOR_CENT / PER_PERIOD) = 14.89€'
  );

  const repFloorTx = evaluateSavebackProgram(
    { ...progVwce, roundingRule: 'FLOOR_CENT', roundingScope: 'PER_TX' },
    movs,
    brokerTxs,
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-12-21'
  );
  // 1461.09 -> 14.61 + 28.69 -> 0.28 = 14.89; verify with 28.69 + 28.69 -> 0.56 (vs 0.57 per-period)
  assertClose(
    repFloorTx.periods.find(p => p.periodKey === '2026-10')!.estimatedBenefit,
    14.89,
    'Ottobre (FLOOR_CENT / PER_TX su 2 tx) = 14.89€'
  );
  const twoTxMovs: NonTickerMovement[] = [
    { id: 'tx1', entityId: 'ent-tr', date: '2026-10-01', type: NonTickerMovementType.CARD_SPEND, amount: 28.69 },
    { id: 'tx2', entityId: 'ent-tr', date: '2026-10-02', type: NonTickerMovementType.CARD_SPEND, amount: 28.69 }
  ];
  const repTwoPerPeriod = evaluateSavebackProgram(
    { ...progVwce, roundingRule: 'FLOOR_CENT', roundingScope: 'PER_PERIOD' },
    twoTxMovs,
    [],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-10-31'
  );
  const repTwoPerTx = evaluateSavebackProgram(
    { ...progVwce, roundingRule: 'FLOOR_CENT', roundingScope: 'PER_TX' },
    twoTxMovs,
    [],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-10-31'
  );
  assertClose(repTwoPerPeriod.periods[0].estimatedBenefit, 0.57, '2×28.69€ PER_PERIOD = floor(0.5738) = 0.57€');
  assertClose(repTwoPerTx.periods[0].estimatedBenefit, 0.56, '2×28.69€ PER_TX = 0.28 + 0.28 = 0.56€');
}

// ============================================================================
// TEST 16: Compensazione entrata Saveback + uscita INVESTMENT automatica (nessun doppio addebito)
// ============================================================================
console.log('\n12. Compensazione Saveback CASHBACK + INVESTMENT abbinati nel saldo liquidità');
{
  const progReinv: SavebackProgramConfig = {
    id: 'sb-reinv-pair',
    entityId: 'ent-tr',
    name: 'Saveback 1%',
    ratePct: 1,
    capPerPeriod: 15,
    periodicity: 'MONTHLY',
    eligibleMovementTypes: [NonTickerMovementType.CARD_SPEND],
    rewardMovementTypes: [NonTickerMovementType.CASHBACK],
    payoutTiming: 'NEXT_PERIOD',
    payoutDayStart: 2,
    roundingRule: 'FLOOR_CENT',
    destination: 'REINVESTED_PORTFOLIO',
    activeFrom: '2026-08-01',
    isActive: true,
    createdAt: '2026-08-01T00:00:00Z'
  };

  const movsDoubleEntry: NonTickerMovement[] = [
    { id: 'd1', entityId: 'ent-tr', date: '2026-08-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
    // Pair 1: +14.99 cashback on 09-01 and -14.99 automatic ETF buy on 09-02
    { id: 'cb1', entityId: 'ent-tr', date: '2026-09-01', type: NonTickerMovementType.CASHBACK, amount: 14.99 },
    { id: 'inv1', entityId: 'ent-tr', date: '2026-09-02', type: NonTickerMovementType.INVESTMENT, amount: 14.99, units: 0.640461, unitPrice: 23.405 },
    // Regular monthly PAC (must NOT be offset)
    { id: 'pac1', entityId: 'ent-tr', date: '2026-09-16', type: NonTickerMovementType.INVESTMENT, amount: 140, units: 6.029025, unitPrice: 23.221 },
    // Pair 2: +15.00 cashback on 10-01 and -15.00 automatic ETF buy on 10-02
    { id: 'cb2', entityId: 'ent-tr', date: '2026-10-01', type: NonTickerMovementType.CASHBACK, amount: 15 },
    { id: 'inv2', entityId: 'ent-tr', date: '2026-10-02', type: NonTickerMovementType.INVESTMENT, amount: 15, units: 0.087422, unitPrice: 171.58 }
  ];

  const balPair = computeActualCashBalance('ent-tr', movsDoubleEntry, DEFAULT_NON_TICKER_MOVEMENT_TYPES, '2026-10-31', [progReinv]);
  assertClose(balPair.actualCashBalance, 860, 'Saldo liquidità non decurtato dai Saveback già abbinati (1000 - 140 = 860€)');
  assertClose(balPair.flowBasedBalance, 860, 'flowBasedBalance coerente con actualCashBalance (860€)');
  assertClose(balPair.reinvestedSavebackExcluded, 29.99, 'Saveback reinvestiti tracciati = 29.99€');
  assertClose(balPair.reinvestedSavebackOffsetAmount ?? 0, 29.99, 'Uscite INVESTMENT compensate = 29.99€');
  assert(balPair.reconciliationStatus === 'OK' && balPair.isReliable, 'Nessun falso WARNING_UNITS_DETECTED con acquisti ETF');

  // Unpaired cashback (no matching INVESTMENT) must still be excluded without offset
  const balSingle = computeActualCashBalance(
    'ent-tr',
    [
      { id: 'd1', entityId: 'ent-tr', date: '2026-08-01', type: NonTickerMovementType.DEPOSIT, amount: 1000 },
      { id: 'cb-only', entityId: 'ent-tr', date: '2026-09-01', type: NonTickerMovementType.CASHBACK, amount: 14.99 }
    ],
    DEFAULT_NON_TICKER_MOVEMENT_TYPES,
    '2026-09-30',
    [progReinv]
  );
  assertClose(balSingle.actualCashBalance, 1000, 'Saveback senza uscita INVESTMENT abbinata escluso dal saldo (1000€)');
  assertClose(balSingle.reinvestedSavebackOffsetAmount ?? 0, 0, 'Nessuna compensazione senza uscita INVESTMENT abbinata');
}

console.log(`\n📊 Riepilogo: ${passed} superati, ${failed} falliti.\n`);
if (failed > 0) {
  process.exit(1);
}
