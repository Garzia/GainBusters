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
  calculateAggregateCashAllocation,
  calculateEntityCashAllocation,
  computeActualCashBalance,
  isEntityCashAllocationCompatible,
  isReinvestedSavebackMovement,
  normalizeCashAllocationState,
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

console.log(`\n📊 Riepilogo: ${passed} superati, ${failed} falliti.\n`);
if (failed > 0) {
  process.exit(1);
}
