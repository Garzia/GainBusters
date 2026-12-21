/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Motore di calcolo per Allocazione Virtuale della Liquidità (Salvadanai virtuali).
 *
 * Principio fondamentale:
 * Un solo saldo finanziario reale, molteplici destinazioni virtuali, nessuna duplicazione patrimoniale.
 *
 * Questo modulo è completamente additivo e separato da nonTickerFinance.ts e finance.ts:
 * non altera mai capitale versato, controvalore, TWRR, MWRR, fiscalità o commissioni.
 */

import {
  CashAllocationEvent,
  CashPot,
  DBState,
  MovementPotAllocation,
  NonTickerEntity,
  NonTickerMovement,
  NonTickerMovementType,
  NonTickerMovementTypeConfig,
  SavebackProgramConfig
} from '../types.ts';
import { cleanFloatNoise } from './finance.ts';
import {
  getStandardDate,
  isFlowInflow,
  isFlowOutflow
} from './nonTickerFinance.ts';

export type CashCoverageStatus =
  | 'DISABLED'
  | 'UNRECONCILED'
  | 'NO_RESERVES'
  | 'COVERED'
  | 'LOW_FREE_CASH'
  | 'DEFICIT';

export type ReconciliationStatus =
  | 'OK'
  | 'WARNING_VALUATION_DIFF'
  | 'WARNING_NEGATIVE'
  | 'WARNING_UNITS_DETECTED';

export interface ActualCashBalanceResult {
  actualCashBalance: number;
  flowBasedBalance: number;
  lastValuationDate: string | null;
  lastValuationAmount: number | null;
  hasValuation: boolean;
  diffFromFlows: number;
  hasUnits: boolean;
  isReliable: boolean;
  reconciliationStatus: ReconciliationStatus;
  warningMessage?: string;
  reinvestedSavebackExcluded: number;
  /** Importo delle uscite INVESTMENT abbinate e compensate 1:1 con benefici Saveback reinvestiti */
  reinvestedSavebackOffsetAmount?: number;
}

export interface PotComputedState {
  pot: CashPot;
  /** Riserva richiesta (soglia fissa per FIXED_RESERVE, saldo allocato per PROJECT_POT / YIELD_ACCUMULATOR) */
  amount: number;
  /** Copertura effettiva determinabile solo se sono impostate priorità o se non vi è deficit */
  effectiveCoverage: number | null;
  /** Scoperto attribuibile al salvadanaio (solo se priorità configurate) */
  shortfall: number | null;
  /** Progresso verso l'obiettivo economico (solo per PROJECT_POT con targetGoalAmount > 0) */
  goalProgressPct: number | null;
  /** Ultima data di movimentazione / evento sul salvadanaio */
  lastActivityDate: string | null;
  /** Numero di eventi / movimenti associati */
  activityCount: number;
  /** Storico soglia per FIXED_RESERVE */
  thresholdHistory: Array<{ date: string; amount: number; eventId: string; notes?: string }>;
}

export interface MovementPotResolution {
  movementId: string;
  allocations: Array<{
    potId: string;
    potName: string;
    amount: number; // positive = into pot, negative = out of pot
    source: 'MANUAL' | 'EVENT' | 'AUTO_YIELD' | 'AUTO_PROJECT';
  }>;
  isAmbiguous: boolean;
  ambiguityReason?: string;
  isReinvestedBenefit: boolean;
}

export interface EntityCashAllocationSummary {
  entityId: string;
  entityName: string;
  currency: string;
  enabled: boolean;
  effectiveDate: string | null;
  actualCashBalance: number;
  reconciliation: ActualCashBalanceResult;
  fixedReservesTotal: number;
  projectPotsTotal: number;
  yieldAccumulatorsTotal: number;
  protectedCash: number;
  freeCashRaw: number;
  spendableCash: number;
  coverageDeficit: number;
  coveredProtectedCash: number;
  coverageRatio: number | null; // 0..1 when protectedCash > 0, else null
  status: CashCoverageStatus;
  hasPriorities: boolean;
  pots: PotComputedState[];
  archivedPots: CashPot[];
  ambiguousMovements: NonTickerMovement[];
  movementResolutionMap: Map<string, MovementPotResolution>;
}

export interface AggregateCashAllocationSummary {
  enabledEntitiesCount: number;
  entities: EntityCashAllocationSummary[];
  totalActualCashBalance: number;
  totalProtectedCash: number;
  totalSpendableCash: number; // sum of entity.spendableCash — NEVER cross-entity netted!
  totalCoverageDeficit: number; // sum of entity.coverageDeficit — NEVER cross-entity netted!
  totalCoveredProtectedCash: number;
  coverageRatio: number | null;
  status: CashCoverageStatus;
  hasAnyCrossEntityOffsetRisk: boolean;
}

export interface CashAllocationTimelinePoint {
  date: string;
  actualCashBalance: number;
  protectedCash: number;
  freeCashRaw: number;
  spendableCash: number;
  coverageDeficit: number;
  isDeficit: boolean;
  potBalances: Record<string, number>;
}

export interface DeficitPeriod {
  startDate: string;
  endDate: string;
  maxDeficit: number;
}

export function roundMoney(val: number): number {
  if (!isFinite(val) || isNaN(val)) return 0;
  return Math.round(cleanFloatNoise(val) * 100) / 100;
}

export function generateCashId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
}

/**
 * Normalizzazione/migrazione idempotente e retrocompatibile dello stato DB.
 * Non modifica mai le entità esistenti sulle quali la funzionalità non è attivata.
 */
export function normalizeCashAllocationState(db: DBState): DBState {
  return {
    ...db,
    cashPots: Array.isArray(db.cashPots) ? db.cashPots : [],
    cashAllocationEvents: Array.isArray(db.cashAllocationEvents) ? db.cashAllocationEvents : [],
    savebackPrograms: Array.isArray(db.savebackPrograms) ? db.savebackPrograms : []
  };
}

/**
 * Ordina i salvadanai secondo `displayOrder` crescente.
 * I salvadanai privi di `displayOrder` seguono preservando il loro ordine originale.
 */
export function sortCashPots(pots: CashPot[]): CashPot[] {
  return [...pots].sort((a, b) => {
    const aHas = a.displayOrder !== undefined && a.displayOrder !== null && !isNaN(Number(a.displayOrder));
    const bHas = b.displayOrder !== undefined && b.displayOrder !== null && !isNaN(Number(b.displayOrder));
    if (aHas && bHas) return Number(a.displayOrder) - Number(b.displayOrder);
    if (aHas) return -1;
    if (bHas) return 1;
    return 0;
  });
}

/**
 * Restituisce un nuovo array `cashPots` in cui i salvadanai dell'entità indicata
 * ricevono un `displayOrder` consecutivo (0, 1, 2, ...) coerente con `orderedPotIds`.
 * Eventuali salvadanai non presenti in `orderedPotIds` vengono accodati preservando il loro ordine.
 */
export function reorderEntityCashPots(
  allPots: CashPot[],
  entityId: string,
  orderedPotIds: string[]
): CashPot[] {
  const entityPots = sortCashPots(allPots.filter(p => p.entityId === entityId));
  const positionMap = new Map<string, number>();
  let nextIdx = 0;

  for (const id of orderedPotIds) {
    if (!positionMap.has(id) && entityPots.some(p => p.id === id)) {
      positionMap.set(id, nextIdx++);
    }
  }
  for (const p of entityPots) {
    if (!positionMap.has(p.id)) {
      positionMap.set(p.id, nextIdx++);
    }
  }

  return allPots.map(p => {
    if (p.entityId !== entityId) return p;
    const order = positionMap.get(p.id);
    if (order === undefined) return p;
    return { ...p, displayOrder: order };
  });
}

/**
 * Verifica compatibilità dell'entità con i Salvadanai virtuali.
 * Esclude automaticamente fondi pensione, TFR, polizze, investimenti privati e strumenti in quote.
 */
function isUnitNavMovement(m: NonTickerMovement): boolean {
  // INVESTMENT / DIVESTMENT rows on cash accounts (e.g. Trade Republic CSV) may carry
  // ETF share counts/prices; those represent traded securities, NOT a NAV-valued cash balance.
  if (
    m.type === NonTickerMovementType.INVESTMENT ||
    m.type === NonTickerMovementType.DIVESTMENT
  ) {
    return false;
  }
  return (
    (m.units !== undefined && m.units !== null && Number(m.units) > 0) ||
    (m.unitPrice !== undefined && m.unitPrice !== null && Number(m.unitPrice) > 0)
  );
}

export function isEntityCashAllocationCompatible(
  entity: NonTickerEntity,
  entityMovements: NonTickerMovement[] = []
): { compatible: boolean; reason?: string } {
  if (entity.category === 'PENSION_FUND') {
    return {
      compatible: false,
      reason: 'I fondi pensione non rappresentano liquidità liberamente allocabile.'
    };
  }
  if (entity.category === 'COMPANY_TFR') {
    return {
      compatible: false,
      reason: 'Il TFR in azienda non è liquidità immediatamente disponibile sul conto.'
    };
  }
  if (entity.category === 'INSURANCE_POLICY') {
    return {
      compatible: false,
      reason: 'Le polizze assicurative non supportano la suddivisione virtuale della liquidità.'
    };
  }
  if (entity.category === 'PRIVATE_INVESTMENT') {
    return {
      compatible: false,
      reason: 'Gli investimenti diretti non rappresentano comparti di liquidità.'
    };
  }

  const hasUnits = entityMovements.some(isUnitNavMovement);
  if (hasUnits) {
    return {
      compatible: false,
      reason: 'Questa entità è valorizzata in quote (NAV/unit) e non è compatibile con i salvadanai di liquidità.'
    };
  }

  return { compatible: true };
}

/**
 * Riconosce se un movimento rappresenta un beneficio cashback/saveback già reinvestito
 * (es. acquistato automaticamente in ETF), per evitare di contarlo come liquidità spendibile.
 */
export function isReinvestedSavebackMovement(
  movement: NonTickerMovement,
  savebackPrograms: SavebackProgramConfig[] = []
): boolean {
  if (movement.importMetadata?.reinvested === true || movement.importMetadata?.isReinvestedBenefit === true) {
    return true;
  }

  const isCashbackLike =
    movement.type === NonTickerMovementType.CASHBACK ||
    movement.type.toUpperCase().includes('SAVEBACK') ||
    movement.type.toUpperCase().includes('CASHBACK');

  if (!isCashbackLike) return false;

  // Explicit flag on cashback movement
  if (movement.isReinvested === true) {
    return true;
  }

  // Match configured saveback program with REINVESTED_PORTFOLIO destination
  const entityPrograms = savebackPrograms.filter(
    p => p.entityId === movement.entityId && p.isActive && p.destination === 'REINVESTED_PORTFOLIO'
  );
  if (entityPrograms.length > 0) {
    const mDate = getStandardDate(movement.date);
    const notesLower = (movement.notes || '').toLowerCase();
    for (const p of entityPrograms) {
      if (mDate < p.activeFrom) continue;
      if (p.activeTo) {
        let maxRewardDate = p.activeTo;
        if (p.payoutTiming === 'NEXT_PERIOD') {
          const [yStr, mStr] = getStandardDate(p.activeTo).split('-');
          const d = new Date(Number(yStr), Number(mStr), 1); // first day of next month
          const lastNext = new Date(d.getFullYear(), d.getMonth() + 1, 0);
          maxRewardDate = `${lastNext.getFullYear()}-${String(lastNext.getMonth() + 1).padStart(2, '0')}-${String(lastNext.getDate()).padStart(2, '0')}`;
        }
        if (mDate > maxRewardDate) continue;
      }
      const rewardTypes = p.rewardMovementTypes && p.rewardMovementTypes.length > 0
        ? p.rewardMovementTypes
        : [NonTickerMovementType.CASHBACK];
      if (!rewardTypes.includes(movement.type)) continue;

      const rewardKeywords = (p.rewardNoteKeywords || []).map(k => k.trim().toLowerCase()).filter(Boolean);
      if (rewardKeywords.length > 0 && !rewardKeywords.some(kw => notesLower.includes(kw))) {
        continue;
      }
      return true;
    }
  }

  return false;
}

/**
 * Calcola l'importo allocabile di un singolo movimento (sempre >= 0).
 */
export function getMovementAllocableAmount(
  movement: NonTickerMovement,
  movementTypeConfigs?: NonTickerMovementTypeConfig[]
): number {
  if (movement.type === NonTickerMovementType.VALUATION) return 0;
  if (movement.type === NonTickerMovementType.RETURN) {
    if (movement.isReinvested === false) return 0;
    const gross = Number(movement.grossReturn) || 0;
    const tax = Number(movement.taxAmount) || 0;
    const net =
      movement.netReturn !== undefined && movement.netReturn !== null
        ? Number(movement.netReturn)
        : Math.max(0, gross - tax);
    return roundMoney(Math.max(0, net));
  }
  if (isFlowInflow(movement.type, movementTypeConfigs) || isFlowOutflow(movement.type, movementTypeConfigs)) {
    return roundMoney(Math.abs(Number(movement.amount) || 0));
  }
  return 0;
}

/**
 * Valida che la somma delle allocazioni manuali su un movimento non superi l'importo allocabile.
 */
export function validateMovementPotAllocations(
  movement: NonTickerMovement,
  allocations: MovementPotAllocation[],
  movementTypeConfigs?: NonTickerMovementTypeConfig[]
): { valid: boolean; error?: string; totalAllocated: number; resolvedAmounts: Map<string, number> } {
  const allocable = getMovementAllocableAmount(movement, movementTypeConfigs);
  const resolvedAmounts = new Map<string, number>();

  if (!allocations || allocations.length === 0) {
    return { valid: true, totalAllocated: 0, resolvedAmounts };
  }

  if (allocable <= 0) {
    return {
      valid: false,
      error: 'Questo movimento non ha un importo allocabile (es. rilevazione saldo o rendimento liquidato esternamente).',
      totalAllocated: 0,
      resolvedAmounts
    };
  }

  let total = 0;
  const seenPots = new Set<string>();

  for (const alloc of allocations) {
    if (!alloc.potId) continue;
    if (seenPots.has(alloc.potId)) {
      return {
        valid: false,
        error: 'Non è possibile associare lo stesso salvadanaio più volte sullo stesso movimento.',
        totalAllocated: total,
        resolvedAmounts
      };
    }
    seenPots.add(alloc.potId);

    let amt = 0;
    if (alloc.amount !== undefined && alloc.amount !== null && !isNaN(Number(alloc.amount))) {
      amt = Number(alloc.amount);
    } else if (alloc.percentage !== undefined && alloc.percentage !== null && !isNaN(Number(alloc.percentage))) {
      amt = allocable * (Number(alloc.percentage) / 100);
    }

    if (amt < 0) {
      return {
        valid: false,
        error: 'Gli importi o le percentuali di allocazione non possono essere negativi.',
        totalAllocated: total,
        resolvedAmounts
      };
    }

    const rounded = roundMoney(amt);
    total = roundMoney(total + rounded);
    resolvedAmounts.set(alloc.potId, rounded);
  }

  // Tolerance of €0.01 for rounding percentages like 33.33% + 33.33% + 33.34%
  if (total > roundMoney(allocable + 0.01)) {
    return {
      valid: false,
      error: `La somma delle allocazioni (${total.toFixed(2)}) supera l'importo allocabile del movimento (${allocable.toFixed(2)}).`,
      totalAllocated: total,
      resolvedAmounts
    };
  }

  return { valid: true, totalAllocated: total, resolvedAmounts };
}

/**
 * Calcola il saldo monetario effettivo di un'entità alla data asOfDate.
 *
 * REGOLE SACRE:
 * - Completamente indipendente dal toggle includeCommissions delle metriche di performance.
 * - Non utilizza mai il capitale netto versato.
 * - Considera solo rendimenti netti effettivamente accreditati (isReinvested !== false).
 * - Rispetta la semantica delle rilevazioni di saldo (VALUATION) senza duplicare movimenti
 *   antecedenti o già inclusi nella rilevazione stessa.
 * - Esclude dal saldo spendibile i benefici Saveback contrassegnati come già reinvestiti.
 */
export function computeActualCashBalance(
  entityId: string,
  movements: NonTickerMovement[],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  asOfDate?: string,
  savebackPrograms: SavebackProgramConfig[] = []
): ActualCashBalanceResult {
  const limitDate = asOfDate ? getStandardDate(asOfDate) : null;

  const entityMovements = movements
    .filter(m => m.entityId === entityId)
    .filter(m => (!limitDate ? true : getStandardDate(m.date) <= limitDate))
    .sort((a, b) => {
      const dCmp = getStandardDate(a.date).localeCompare(getStandardDate(b.date));
      if (dCmp !== 0) return dCmp;
      // Same-day ordering: regular flows and returns before VALUATION snapshot so
      // a snapshot at end-of-day reflects same-day movements without double counting
      const isValA = a.type === NonTickerMovementType.VALUATION ? 1 : 0;
      const isValB = b.type === NonTickerMovementType.VALUATION ? 1 : 0;
      if (isValA !== isValB) return isValA - isValB;
      return a.id.localeCompare(b.id);
    });

  const pairedReinvestmentOutflowIds = new Set<string>();
  let reinvestedSavebackOffsetAmount = 0;

  // Match reinvested Saveback/Cashback inflows to their corresponding automatic INVESTMENT outflows
  // (e.g. +14.99€ CASHBACK on day 1 and -14.99€ INVESTMENT on day 2) so the pair nets to 0€ instead
  // of subtracting the purchase twice from spendable cash.
  const dateToUtcMs = (dStr: string): number => new Date(`${dStr}T00:00:00Z`).getTime();
  const MAX_REINVEST_LAG_DAYS = 10;
  for (let i = 0; i < entityMovements.length; i++) {
    const cb = entityMovements[i];
    if (!isFlowInflow(cb.type, movementTypeConfigs)) continue;
    if (!isReinvestedSavebackMovement(cb, savebackPrograms)) continue;
    const cbAmt = roundMoney(Math.abs(Number(cb.amount) || 0));
    if (cbAmt <= 0) continue;
    const cbMs = dateToUtcMs(getStandardDate(cb.date));

    for (let j = i + 1; j < entityMovements.length; j++) {
      const candidate = entityMovements[j];
      // Do not pair across a VALUATION snapshot boundary
      if (candidate.type === NonTickerMovementType.VALUATION) break;
      const candMs = dateToUtcMs(getStandardDate(candidate.date));
      const lagDays = (candMs - cbMs) / 86_400_000;
      if (lagDays > MAX_REINVEST_LAG_DAYS) break;
      if (pairedReinvestmentOutflowIds.has(candidate.id)) continue;
      if (candidate.type !== NonTickerMovementType.INVESTMENT) continue;
      if (!isFlowOutflow(candidate.type, movementTypeConfigs)) continue;
      const candAmt = roundMoney(Math.abs(Number(candidate.amount) || 0));
      if (Math.abs(candAmt - cbAmt) <= 0.05) {
        pairedReinvestmentOutflowIds.add(candidate.id);
        reinvestedSavebackOffsetAmount = roundMoney(reinvestedSavebackOffsetAmount + candAmt);
        break;
      }
    }
  }

  let flowBasedBalance = 0;
  let actualBalance = 0;
  let lastValuationDate: string | null = null;
  let lastValuationAmount: number | null = null;
  let flowBalanceAtLastValuation = 0;
  let hasValuation = false;
  let hasUnits = false;
  let reinvestedSavebackExcluded = 0;

  for (const m of entityMovements) {
    if (isUnitNavMovement(m)) {
      hasUnits = true;
    }

    const dStr = getStandardDate(m.date);
    const isInf = isFlowInflow(m.type, movementTypeConfigs);
    const isOut = isFlowOutflow(m.type, movementTypeConfigs);

    if (isInf) {
      const amt = Number(m.amount) || 0;
      // Reinvested Saveback does NOT increase spendable cash balance
      if (isReinvestedSavebackMovement(m, savebackPrograms)) {
        reinvestedSavebackExcluded = roundMoney(reinvestedSavebackExcluded + amt);
        continue;
      }
      flowBasedBalance = roundMoney(flowBasedBalance + amt);
      actualBalance = roundMoney(actualBalance + amt);
    } else if (isOut) {
      if (pairedReinvestmentOutflowIds.has(m.id)) {
        continue;
      }
      const amt = Number(m.amount) || 0;
      flowBasedBalance = roundMoney(flowBasedBalance - amt);
      actualBalance = roundMoney(actualBalance - amt);
    } else if (m.type === NonTickerMovementType.RETURN) {
      if (m.isReinvested !== false) {
        const gross = Number(m.grossReturn) || 0;
        const tax = Number(m.taxAmount) || 0;
        const net =
          m.netReturn !== undefined && m.netReturn !== null
            ? Number(m.netReturn)
            : Math.max(0, gross - tax);
        flowBasedBalance = roundMoney(flowBasedBalance + net);
        actualBalance = roundMoney(actualBalance + net);
      }
    } else if (m.type === NonTickerMovementType.VALUATION) {
      const val = Number(m.valuation) || 0;
      hasValuation = true;
      lastValuationDate = dStr;
      lastValuationAmount = roundMoney(val);
      flowBalanceAtLastValuation = flowBasedBalance;
      actualBalance = roundMoney(val);
    }
  }

  const diffFromFlows = hasValuation ? roundMoney(lastValuationAmount! - flowBalanceAtLastValuation) : 0;

  let reconciliationStatus: ReconciliationStatus = 'OK';
  let warningMessage: string | undefined;
  let isReliable = true;

  if (hasUnits) {
    reconciliationStatus = 'WARNING_UNITS_DETECTED';
    isReliable = false;
    warningMessage =
      'Sono presenti movimenti espressi in quote: il saldo rilevato potrebbe rappresentare valore di mercato anziché liquidità disponibile.';
  } else if (actualBalance < -0.005) {
    reconciliationStatus = 'WARNING_NEGATIVE';
    isReliable = false;
    warningMessage =
      'Il saldo effettivo calcolato risulta negativo. Verifica eventuali versamenti mancanti o rilevazioni di saldo.';
  } else if (hasValuation && Math.abs(diffFromFlows) > 0.05) {
    reconciliationStatus = 'WARNING_VALUATION_DIFF';
    isReliable = false;
    warningMessage = `Differenza di ${diffFromFlows >= 0 ? '+' : ''}${diffFromFlows.toFixed(2)} tra l'ultima rilevazione saldo e la somma dei movimenti contabilizzati.`;
  }

  return {
    actualCashBalance: roundMoney(actualBalance),
    flowBasedBalance: roundMoney(flowBasedBalance),
    lastValuationDate,
    lastValuationAmount,
    hasValuation,
    diffFromFlows,
    hasUnits,
    isReliable,
    reconciliationStatus,
    warningMessage,
    reinvestedSavebackExcluded: roundMoney(reinvestedSavebackExcluded),
    reinvestedSavebackOffsetAmount: roundMoney(reinvestedSavebackOffsetAmount)
  };
}

/**
 * Calcola lo stato completo di allocazione virtuale della liquidità per una singola entità.
 * Event-sourced: i saldi virtuali sono sempre ricostruiti dagli eventi e dai movimenti.
 */
export function calculateEntityCashAllocation(
  entity: NonTickerEntity,
  allMovements: NonTickerMovement[],
  allPots: CashPot[],
  allEvents: CashAllocationEvent[],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  asOfDate?: string,
  savebackPrograms: SavebackProgramConfig[] = []
): EntityCashAllocationSummary {
  const limitDate = asOfDate ? getStandardDate(asOfDate) : null;
  const config = entity.virtualCashConfig;

  const reconciliation = computeActualCashBalance(
    entity.id,
    allMovements,
    movementTypeConfigs,
    limitDate || undefined,
    savebackPrograms
  );

  const entityPots = allPots.filter(p => p.entityId === entity.id);
  const activePots = entityPots.filter(p => !p.isArchived);
  const archivedPots = entityPots.filter(p => !!p.isArchived);

  if (!config?.enabled) {
    const freeCashRaw = reconciliation.actualCashBalance;
    return {
      entityId: entity.id,
      entityName: entity.name,
      currency: entity.currency || 'EUR',
      enabled: false,
      effectiveDate: config?.effectiveDate || null,
      actualCashBalance: reconciliation.actualCashBalance,
      reconciliation,
      fixedReservesTotal: 0,
      projectPotsTotal: 0,
      yieldAccumulatorsTotal: 0,
      protectedCash: 0,
      freeCashRaw,
      spendableCash: roundMoney(Math.max(0, freeCashRaw)),
      coverageDeficit: roundMoney(Math.max(0, -freeCashRaw)),
      coveredProtectedCash: 0,
      coverageRatio: null,
      status: 'DISABLED',
      hasPriorities: false,
      pots: [],
      archivedPots,
      ambiguousMovements: [],
      movementResolutionMap: new Map()
    };
  }

  const entityEffectiveDate = config.effectiveDate ? getStandardDate(config.effectiveDate) : '0000-01-01';

  // Map potId -> running state (only pots active and with effectiveDate <= limitDate are included in reserves)
  const potMap = new Map<string, CashPot>();
  const potBalances = new Map<string, number>();
  const potLastActivity = new Map<string, string>();
  const potActivityCount = new Map<string, number>();
  const potThresholdHistory = new Map<
    string,
    Array<{ date: string; amount: number; eventId: string; notes?: string }>
  >();

  for (const pot of entityPots) {
    potMap.set(pot.id, pot);
    potBalances.set(pot.id, 0);
    potActivityCount.set(pot.id, 0);
    potThresholdHistory.set(pot.id, []);
  }

  const markActivity = (potId: string, dStr: string) => {
    const prev = potLastActivity.get(potId);
    if (!prev || dStr > prev) potLastActivity.set(potId, dStr);
    potActivityCount.set(potId, (potActivityCount.get(potId) || 0) + 1);
  };

  // Track which (movementId, potId) or movementExternalId already has an explicit persisted event
  // so we never double-count an imported/replayed movement.
  const explicitEventMovementKeys = new Set<string>();
  const explicitEventMovementIds = new Set<string>();

  const movementResolutionMap = new Map<string, MovementPotResolution>();
  const addMovementResolution = (
    movementId: string,
    potId: string,
    amount: number,
    source: 'MANUAL' | 'EVENT' | 'AUTO_YIELD' | 'AUTO_PROJECT'
  ) => {
    const pot = potMap.get(potId);
    const existing = movementResolutionMap.get(movementId) || {
      movementId,
      allocations: [],
      isAmbiguous: false,
      isReinvestedBenefit: false
    };
    existing.allocations.push({
      potId,
      potName: pot?.name || potId,
      amount: roundMoney(amount),
      source
    });
    movementResolutionMap.set(movementId, existing);
  };

  // 1. Pre-index explicit movement-linked event keys (deduplication across dates)
  const entityEvents = allEvents
    .filter(ev => ev.entityId === entity.id)
    .filter(ev => (!limitDate ? true : getStandardDate(ev.date) <= limitDate));

  for (const ev of entityEvents) {
    if (ev.type === 'MOVEMENT_ALLOCATION' || ev.type === 'YIELD_ALLOCATION') {
      const potKeyId = ev.targetPotId && ev.targetPotId !== 'FREE_CASH' ? ev.targetPotId : ev.sourcePotId;
      if (ev.movementId && potKeyId) {
        explicitEventMovementIds.add(ev.movementId);
      }
    }
  }

  const entityMovements = allMovements
    .filter(m => m.entityId === entity.id)
    .filter(m => (!limitDate ? true : getStandardDate(m.date) <= limitDate));

  // Build unified chronological timeline:
  // Same-day order: 0 = INITIAL_ALLOCATION, 1 = MOVEMENT_ALLOCATION/YIELD_ALLOCATION,
  // 2 = movement inflows/returns, 3 = movement outflows, 4 = TARGET_ADJUSTMENT/ALLOCATE/RELEASE/REALLOCATE
  type TimelineEntry =
    | { kind: 'EVENT'; date: string; order: number; tie: string; ev: CashAllocationEvent }
    | { kind: 'MOVEMENT'; date: string; order: number; tie: string; m: NonTickerMovement };

  const timeline: TimelineEntry[] = [];

  for (const ev of entityEvents) {
    const dStr = getStandardDate(ev.date);
    let order = 4;
    if (ev.type === 'INITIAL_ALLOCATION') order = 0;
    else if (ev.type === 'MOVEMENT_ALLOCATION' || ev.type === 'YIELD_ALLOCATION') order = 1;
    timeline.push({
      kind: 'EVENT',
      date: dStr,
      order,
      tie: `${ev.createdAt || ''}::${ev.id}`,
      ev
    });
  }

  for (const m of entityMovements) {
    const dStr = getStandardDate(m.date);
    const isOut = isFlowOutflow(m.type, movementTypeConfigs);
    timeline.push({
      kind: 'MOVEMENT',
      date: dStr,
      order: isOut ? 3 : 2,
      tie: m.id,
      m
    });
  }

  timeline.sort((a, b) => {
    const dCmp = a.date.localeCompare(b.date);
    if (dCmp !== 0) return dCmp;
    if (a.order !== b.order) return a.order - b.order;
    return a.tie.localeCompare(b.tie);
  });

  // Track if a FIXED_RESERVE has any event establishing its threshold yet
  const fixedReserveInitialized = new Set<string>();
  const ambiguousMovements: NonTickerMovement[] = [];
  const seenAutoExternalKeys = new Set<string>();

  for (const entry of timeline) {
    if (entry.kind === 'EVENT') {
      const ev = entry.ev;
      const dStr = entry.date;
      const amt = roundMoney(Math.max(0, Number(ev.amount) || 0));

      // Deduplicate explicit movement-linked events by movementId + target/source pot OR externalId + pot
      if (ev.type === 'MOVEMENT_ALLOCATION' || ev.type === 'YIELD_ALLOCATION') {
        const potKeyId = ev.targetPotId && ev.targetPotId !== 'FREE_CASH' ? ev.targetPotId : ev.sourcePotId;
        if (ev.movementId && potKeyId) {
          const key = `${ev.movementId}::${potKeyId}`;
          if (explicitEventMovementKeys.has(key)) continue;
          explicitEventMovementKeys.add(key);
        }
        if (ev.movementExternalId && potKeyId) {
          const extKey = `EXT::${ev.movementExternalId}::${potKeyId}`;
          if (explicitEventMovementKeys.has(extKey)) continue;
          explicitEventMovementKeys.add(extKey);
        }
      }

      switch (ev.type) {
        case 'INITIAL_ALLOCATION': {
          if (ev.targetPotId && ev.targetPotId !== 'FREE_CASH') {
            const targetPot = potMap.get(ev.targetPotId);
            if (!targetPot) break;
            if (targetPot.type === 'FIXED_RESERVE') {
              potBalances.set(targetPot.id, amt);
              fixedReserveInitialized.add(targetPot.id);
              potThresholdHistory.get(targetPot.id)?.push({
                date: dStr,
                amount: amt,
                eventId: ev.id,
                notes: ev.notes || 'Soglia iniziale'
              });
            } else {
              potBalances.set(targetPot.id, roundMoney((potBalances.get(targetPot.id) || 0) + amt));
            }
            markActivity(targetPot.id, dStr);
          }
          break;
        }

        case 'TARGET_ADJUSTMENT': {
          if (ev.targetPotId && ev.targetPotId !== 'FREE_CASH') {
            const targetPot = potMap.get(ev.targetPotId);
            if (!targetPot) break;
            if (targetPot.type === 'FIXED_RESERVE') {
              potBalances.set(targetPot.id, amt);
              fixedReserveInitialized.add(targetPot.id);
              potThresholdHistory.get(targetPot.id)?.push({
                date: dStr,
                amount: amt,
                eventId: ev.id,
                notes: ev.notes || 'Variazione soglia'
              });
              markActivity(targetPot.id, dStr);
            }
            // Note: TARGET_ADJUSTMENT on PROJECT_POT only changes the informational goal, not reserved cash!
          }
          break;
        }

        case 'ALLOCATE': {
          if (ev.targetPotId && ev.targetPotId !== 'FREE_CASH') {
            const targetPot = potMap.get(ev.targetPotId);
            if (!targetPot) break;
            const next = roundMoney((potBalances.get(targetPot.id) || 0) + amt);
            potBalances.set(targetPot.id, next);
            if (targetPot.type === 'FIXED_RESERVE') {
              fixedReserveInitialized.add(targetPot.id);
              potThresholdHistory.get(targetPot.id)?.push({
                date: dStr,
                amount: next,
                eventId: ev.id,
                notes: ev.notes || 'Incremento riserva'
              });
            }
            markActivity(targetPot.id, dStr);
          }
          break;
        }

        case 'RELEASE': {
          if (ev.sourcePotId && ev.sourcePotId !== 'FREE_CASH') {
            const sourcePot = potMap.get(ev.sourcePotId);
            if (!sourcePot) break;
            const next = roundMoney(Math.max(0, (potBalances.get(sourcePot.id) || 0) - amt));
            potBalances.set(sourcePot.id, next);
            if (sourcePot.type === 'FIXED_RESERVE') {
              fixedReserveInitialized.add(sourcePot.id);
              potThresholdHistory.get(sourcePot.id)?.push({
                date: dStr,
                amount: next,
                eventId: ev.id,
                notes: ev.notes || 'Riduzione riserva'
              });
            }
            markActivity(sourcePot.id, dStr);
          }
          break;
        }

        case 'REALLOCATE': {
          // Atomic move: decrease source (if not FREE_CASH), increase target (if not FREE_CASH).
          // If target is FIXED_RESERVE, increasing its threshold while decreasing dynamic source avoids double counting!
          if (ev.sourcePotId && ev.sourcePotId !== 'FREE_CASH') {
            const sourcePot = potMap.get(ev.sourcePotId);
            if (sourcePot) {
              const nextSource = roundMoney(Math.max(0, (potBalances.get(sourcePot.id) || 0) - amt));
              potBalances.set(sourcePot.id, nextSource);
              if (sourcePot.type === 'FIXED_RESERVE') {
                fixedReserveInitialized.add(sourcePot.id);
                potThresholdHistory.get(sourcePot.id)?.push({
                  date: dStr,
                  amount: nextSource,
                  eventId: ev.id,
                  notes: ev.notes || 'Riallocazione in uscita'
                });
              }
              markActivity(sourcePot.id, dStr);
            }
          }
          if (ev.targetPotId && ev.targetPotId !== 'FREE_CASH') {
            const targetPot = potMap.get(ev.targetPotId);
            if (targetPot) {
              const nextTarget = roundMoney((potBalances.get(targetPot.id) || 0) + amt);
              potBalances.set(targetPot.id, nextTarget);
              if (targetPot.type === 'FIXED_RESERVE') {
                fixedReserveInitialized.add(targetPot.id);
                potThresholdHistory.get(targetPot.id)?.push({
                  date: dStr,
                  amount: nextTarget,
                  eventId: ev.id,
                  notes: ev.notes || 'Incremento riserva da riallocazione'
                });
              }
              markActivity(targetPot.id, dStr);
            }
          }
          break;
        }

        case 'MOVEMENT_ALLOCATION':
        case 'YIELD_ALLOCATION': {
          if (ev.targetPotId && ev.targetPotId !== 'FREE_CASH') {
            const targetPot = potMap.get(ev.targetPotId);
            if (targetPot && targetPot.type !== 'FIXED_RESERVE') {
              potBalances.set(targetPot.id, roundMoney((potBalances.get(targetPot.id) || 0) + amt));
              markActivity(targetPot.id, dStr);
              if (ev.movementId) addMovementResolution(ev.movementId, targetPot.id, amt, 'EVENT');
            }
          }
          if (ev.sourcePotId && ev.sourcePotId !== 'FREE_CASH') {
            const sourcePot = potMap.get(ev.sourcePotId);
            if (sourcePot && sourcePot.type !== 'FIXED_RESERVE') {
              potBalances.set(sourcePot.id, roundMoney(Math.max(0, (potBalances.get(sourcePot.id) || 0) - amt)));
              markActivity(sourcePot.id, dStr);
              if (ev.movementId) addMovementResolution(ev.movementId, sourcePot.id, -amt, 'EVENT');
            }
          }
          break;
        }
      }
      continue;
    }

    // MOVEMENT entry
    const m = entry.m;
    const dStr = entry.date;
    if (m.type === NonTickerMovementType.VALUATION) continue;

    // Flag reinvested saveback clearly
    if (isReinvestedSavebackMovement(m, savebackPrograms)) {
      movementResolutionMap.set(m.id, {
        movementId: m.id,
        allocations: [],
        isAmbiguous: false,
        isReinvestedBenefit: true
      });
      continue;
    }

    // Priority 1: Manual allocations attached directly to movement (valid even if before/after pot auto-rules)
    if (m.potAllocations && m.potAllocations.length > 0) {
      const validation = validateMovementPotAllocations(m, m.potAllocations, movementTypeConfigs);
      if (validation.valid) {
        const isOut = isFlowOutflow(m.type, movementTypeConfigs);
        const isRet = m.type === NonTickerMovementType.RETURN;
        if (isRet && m.isReinvested === false) continue;

        validation.resolvedAmounts.forEach((allocAmt, potId) => {
          if (allocAmt <= 0) return;
          const pot = potMap.get(potId);
          if (!pot || pot.type === 'FIXED_RESERVE') return;

          // Skip if an explicit persisted event already recorded this movement+pot
          if (explicitEventMovementKeys.has(`${m.id}::${potId}`)) return;

          if (isOut) {
            potBalances.set(potId, roundMoney(Math.max(0, (potBalances.get(potId) || 0) - allocAmt)));
            addMovementResolution(m.id, potId, -allocAmt, 'MANUAL');
          } else {
            potBalances.set(potId, roundMoney((potBalances.get(potId) || 0) + allocAmt));
            addMovementResolution(m.id, potId, allocAmt, 'MANUAL');
          }
          markActivity(potId, dStr);
        });
      }
      continue;
    }

    // Priority 2: Already handled by explicit MOVEMENT_ALLOCATION / YIELD_ALLOCATION event
    if (explicitEventMovementIds.has(m.id)) {
      continue;
    }

    // Skip movements strictly before entity effectiveDate for automatic rules
    // (Prevents historical returns/movements from being retroactively double-allocated!)
    if (dStr < entityEffectiveDate) continue;

    // Deduplicate auto-allocation by externalId so re-imported duplicates never double-feed
    if (m.externalId) {
      const extAutoKey = `${entity.id}::${m.externalId.trim().toLowerCase()}`;
      if (seenAutoExternalKeys.has(extAutoKey)) continue;
      seenAutoExternalKeys.add(extAutoKey);
    }

    // Priority 3A: Automatic Yield Accumulator for accredited net returns
    if (m.type === NonTickerMovementType.RETURN && m.isReinvested !== false) {
      const gross = Number(m.grossReturn) || 0;
      const tax = Number(m.taxAmount) || 0;
      const net =
        m.netReturn !== undefined && m.netReturn !== null
          ? Number(m.netReturn)
          : Math.max(0, gross - tax);

      if (net > 0) {
        const yieldPots = activePots.filter(p => {
          if (p.type !== 'YIELD_ACCUMULATOR') return false;
          const potEff = p.effectiveDate ? getStandardDate(p.effectiveDate) : entityEffectiveDate;
          if (dStr < potEff) return false;
          return p.autoRules?.includeReturns === true || config.autoAllocateYieldsToPotId === p.id;
        });

        if (yieldPots.length === 1) {
          const yp = yieldPots[0];
          const netRounded = roundMoney(net);
          potBalances.set(yp.id, roundMoney((potBalances.get(yp.id) || 0) + netRounded));
          markActivity(yp.id, dStr);
          addMovementResolution(m.id, yp.id, netRounded, 'AUTO_YIELD');
        } else if (yieldPots.length > 1) {
          ambiguousMovements.push(m);
          movementResolutionMap.set(m.id, {
            movementId: m.id,
            allocations: [],
            isAmbiguous: true,
            ambiguityReason: 'Più accumulatori di rendimenti attivi: ripartizione esplicita richiesta.',
            isReinvestedBenefit: false
          });
        }
      }
      continue;
    }

    // Priority 3B: Unambiguous project-linked automatic routing
    const projIds = m.projectIds || [];
    if (projIds.length === 0) continue;

    const isInf = isFlowInflow(m.type, movementTypeConfigs);
    const isOut = isFlowOutflow(m.type, movementTypeConfigs);
    if (!isInf && !isOut) continue;

    // Exclude account costs (fees, stamp duties) from auto-releasing project reserves
    const isAccountCost =
      m.type === NonTickerMovementType.STAMP_DUTY_CASH ||
      m.type === NonTickerMovementType.FEE ||
      m.type === NonTickerMovementType.STAMP_DUTY_PORTFOLIO;
    if (isAccountCost) continue;

    const matchingAutoPots = activePots.filter(p => {
      if (p.type !== 'PROJECT_POT') return false;
      const potEff = p.effectiveDate ? getStandardDate(p.effectiveDate) : entityEffectiveDate;
      if (dStr < potEff) return false;
      const ruleProjId = p.autoRules?.projectId;
      if (!ruleProjId || !projIds.includes(ruleProjId)) return false;
      const mode = p.autoRules?.mode || 'BOTH';
      if (mode === 'INFLOW_ONLY' && !isInf) return false;
      if (mode === 'OUTFLOW_ONLY' && !isOut) return false;
      if (p.autoRules?.movementTypes && p.autoRules.movementTypes.length > 0) {
        if (!p.autoRules.movementTypes.includes(m.type)) return false;
      }
      return true;
    });

    if (matchingAutoPots.length === 0) continue;

    if (projIds.length > 1 || matchingAutoPots.length > 1) {
      // Ambiguous multi-project movement: NEVER duplicate the amount!
      ambiguousMovements.push(m);
      movementResolutionMap.set(m.id, {
        movementId: m.id,
        allocations: [],
        isAmbiguous: true,
        ambiguityReason:
          'Movimento associato a più progetti/salvadanai: indica manualmente la ripartizione per evitare duplicazioni.',
        isReinvestedBenefit: false
      });
      continue;
    }

    const targetPot = matchingAutoPots[0];
    const amt = roundMoney(Math.abs(Number(m.amount) || 0));
    if (amt <= 0) continue;

    if (isOut) {
      potBalances.set(targetPot.id, roundMoney(Math.max(0, (potBalances.get(targetPot.id) || 0) - amt)));
      addMovementResolution(m.id, targetPot.id, -amt, 'AUTO_PROJECT');
    } else {
      potBalances.set(targetPot.id, roundMoney((potBalances.get(targetPot.id) || 0) + amt));
      addMovementResolution(m.id, targetPot.id, amt, 'AUTO_PROJECT');
    }
    markActivity(targetPot.id, dStr);
  }

  // Fallback for any FIXED_RESERVE that has NO threshold events at all, only if its effectiveDate <= limitDate
  for (const pot of activePots) {
    if (pot.type === 'FIXED_RESERVE' && !fixedReserveInitialized.has(pot.id)) {
      const potEff = pot.effectiveDate ? getStandardDate(pot.effectiveDate) : entityEffectiveDate;
      if (!limitDate || potEff <= limitDate) {
        const base = roundMoney(Math.max(0, Number(pot.fixedReserveAmount) || 0));
        potBalances.set(pot.id, base);
        if (base > 0) {
          potThresholdHistory.get(pot.id)?.push({
            date: potEff,
            amount: base,
            eventId: `default-${pot.id}`,
            notes: 'Soglia configurata'
          });
        }
      }
    }
  }

  // 3. Aggregate totals strictly over active (non-archived) pots effective by limitDate
  const effectiveActivePots = sortCashPots(
    activePots.filter(p => {
      const potEff = p.effectiveDate ? getStandardDate(p.effectiveDate) : entityEffectiveDate;
      return !limitDate || potEff <= limitDate;
    })
  );

  let fixedReservesTotal = 0;
  let projectPotsTotal = 0;
  let yieldAccumulatorsTotal = 0;

  for (const pot of effectiveActivePots) {
    const amt = roundMoney(Math.max(0, potBalances.get(pot.id) || 0));
    if (pot.type === 'FIXED_RESERVE') fixedReservesTotal = roundMoney(fixedReservesTotal + amt);
    else if (pot.type === 'PROJECT_POT') projectPotsTotal = roundMoney(projectPotsTotal + amt);
    else if (pot.type === 'YIELD_ACCUMULATOR') yieldAccumulatorsTotal = roundMoney(yieldAccumulatorsTotal + amt);
  }

  const protectedCash = roundMoney(fixedReservesTotal + projectPotsTotal + yieldAccumulatorsTotal);
  const actualCashBalance = reconciliation.actualCashBalance;
  const freeCashRaw = roundMoney(actualCashBalance - protectedCash);
  const spendableCash = roundMoney(Math.max(0, freeCashRaw));
  const coverageDeficit = roundMoney(Math.max(0, -freeCashRaw));
  const coveredProtectedCash = roundMoney(Math.min(protectedCash, Math.max(0, actualCashBalance)));
  const coverageRatio = protectedCash > 0 ? cleanFloatNoise(coveredProtectedCash / protectedCash) : null;

  // 4. Optional Priority-based Coverage Distribution
  const hasPriorities = effectiveActivePots.some(
    p => p.priority !== undefined && p.priority !== null && !isNaN(Number(p.priority))
  );

  const effectiveCoverageMap = new Map<string, number | null>();
  const shortfallMap = new Map<string, number | null>();

  if (protectedCash === 0) {
    for (const p of effectiveActivePots) {
      effectiveCoverageMap.set(p.id, 0);
      shortfallMap.set(p.id, 0);
    }
  } else if (coverageDeficit === 0) {
    for (const p of effectiveActivePots) {
      const amt = roundMoney(Math.max(0, potBalances.get(p.id) || 0));
      effectiveCoverageMap.set(p.id, amt);
      shortfallMap.set(p.id, 0);
    }
  } else if (hasPriorities) {
    let remainingActual = roundMoney(Math.max(0, actualCashBalance));
    const orderedPots = [...effectiveActivePots].sort((a, b) => {
      const pa = a.priority !== undefined && a.priority !== null ? Number(a.priority) : Number.MAX_SAFE_INTEGER;
      const pb = b.priority !== undefined && b.priority !== null ? Number(b.priority) : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return (a.effectiveDate || '').localeCompare(b.effectiveDate || '');
    });

    for (const p of orderedPots) {
      const required = roundMoney(Math.max(0, potBalances.get(p.id) || 0));
      const covered = roundMoney(Math.min(required, remainingActual));
      remainingActual = roundMoney(Math.max(0, remainingActual - covered));
      effectiveCoverageMap.set(p.id, covered);
      shortfallMap.set(p.id, roundMoney(required - covered));
    }
  } else {
    // No priorities configured: DO NOT arbitrarily attribute the deficit to any specific pot!
    for (const p of effectiveActivePots) {
      effectiveCoverageMap.set(p.id, null);
      shortfallMap.set(p.id, null);
    }
  }

  // 5. Visual Status Determination
  let status: CashCoverageStatus = 'COVERED';
  if (!reconciliation.isReliable && coverageDeficit === 0) {
    status = 'UNRECONCILED';
  } else if (protectedCash === 0) {
    status = reconciliation.isReliable ? 'NO_RESERVES' : 'UNRECONCILED';
  } else if (coverageDeficit > 0.005) {
    status = 'DEFICIT';
  } else {
    const lowThreshold = Math.max(100, Math.min(protectedCash * 0.1, actualCashBalance * 0.1));
    if (freeCashRaw < lowThreshold) {
      status = 'LOW_FREE_CASH';
    } else {
      status = 'COVERED';
    }
  }

  const pots: PotComputedState[] = effectiveActivePots.map(pot => {
    const amount = roundMoney(Math.max(0, potBalances.get(pot.id) || 0));
    const goalProgressPct =
      pot.type === 'PROJECT_POT' && pot.targetGoalAmount && pot.targetGoalAmount > 0
        ? roundMoney(Math.min(999, (amount / pot.targetGoalAmount) * 100))
        : null;

    return {
      pot,
      amount,
      effectiveCoverage: effectiveCoverageMap.get(pot.id) ?? null,
      shortfall: shortfallMap.get(pot.id) ?? null,
      goalProgressPct,
      lastActivityDate: potLastActivity.get(pot.id) || pot.effectiveDate || null,
      activityCount: potActivityCount.get(pot.id) || 0,
      thresholdHistory: potThresholdHistory.get(pot.id) || []
    };
  });

  return {
    entityId: entity.id,
    entityName: entity.name,
    currency: entity.currency || 'EUR',
    enabled: true,
    effectiveDate: entityEffectiveDate === '0000-01-01' ? null : entityEffectiveDate,
    actualCashBalance,
    reconciliation,
    fixedReservesTotal,
    projectPotsTotal,
    yieldAccumulatorsTotal,
    protectedCash,
    freeCashRaw,
    spendableCash,
    coverageDeficit,
    coveredProtectedCash,
    coverageRatio,
    status,
    hasPriorities,
    pots,
    archivedPots,
    ambiguousMovements,
    movementResolutionMap
  };
}

/**
 * Vista aggregata tra più entità.
 * REGOLA DI SICUREZZA:
 * Calcola la copertura per singola entità senza MAI compensare automaticamente
 * il deficit di un conto con la liquidità libera di un altro conto.
 */
export function calculateAggregateCashAllocation(
  entities: NonTickerEntity[],
  allMovements: NonTickerMovement[],
  allPots: CashPot[],
  allEvents: CashAllocationEvent[],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  asOfDate?: string,
  savebackPrograms: SavebackProgramConfig[] = []
): AggregateCashAllocationSummary {
  const enabledEntities = entities.filter(e => e.virtualCashConfig?.enabled);
  const summaries = enabledEntities.map(ent =>
    calculateEntityCashAllocation(ent, allMovements, allPots, allEvents, movementTypeConfigs, asOfDate, savebackPrograms)
  );

  const totalActualCashBalance = roundMoney(summaries.reduce((s, e) => s + e.actualCashBalance, 0));
  const totalProtectedCash = roundMoney(summaries.reduce((s, e) => s + e.protectedCash, 0));
  const totalSpendableCash = roundMoney(summaries.reduce((s, e) => s + e.spendableCash, 0));
  const totalCoverageDeficit = roundMoney(summaries.reduce((s, e) => s + e.coverageDeficit, 0));
  const totalCoveredProtectedCash = roundMoney(summaries.reduce((s, e) => s + e.coveredProtectedCash, 0));
  const coverageRatio =
    totalProtectedCash > 0 ? cleanFloatNoise(totalCoveredProtectedCash / totalProtectedCash) : null;

  const hasDeficit = totalCoverageDeficit > 0.005;
  const hasAnyUnreconciled = summaries.some(s => s.status === 'UNRECONCILED');
  const hasAnyLow = summaries.some(s => s.status === 'LOW_FREE_CASH');
  const hasAnyCrossEntityOffsetRisk = hasDeficit && totalSpendableCash > 0;

  let status: CashCoverageStatus = 'DISABLED';
  if (summaries.length === 0) status = 'DISABLED';
  else if (hasDeficit) status = 'DEFICIT';
  else if (hasAnyUnreconciled) status = 'UNRECONCILED';
  else if (totalProtectedCash === 0) status = 'NO_RESERVES';
  else if (hasAnyLow) status = 'LOW_FREE_CASH';
  else status = 'COVERED';

  return {
    enabledEntitiesCount: summaries.length,
    entities: summaries,
    totalActualCashBalance,
    totalProtectedCash,
    totalSpendableCash,
    totalCoverageDeficit,
    totalCoveredProtectedCash,
    coverageRatio,
    status,
    hasAnyCrossEntityOffsetRisk
  };
}

/**
 * Costruisce la timeline storica dedicata ai salvadanai virtuali.
 * Rispetta rigorosamente le date di decorrenza: non proietta retroattivamente
 * le soglie attuali sui periodi precedenti alla loro introduzione.
 */
export function buildCashAllocationTimeline(
  entity: NonTickerEntity,
  allMovements: NonTickerMovement[],
  allPots: CashPot[],
  allEvents: CashAllocationEvent[],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  startDate?: string,
  endDate?: string,
  savebackPrograms: SavebackProgramConfig[] = []
): { points: CashAllocationTimelinePoint[]; deficitPeriods: DeficitPeriod[] } {
  if (!entity.virtualCashConfig?.enabled) {
    return { points: [], deficitPeriods: [] };
  }

  const effectiveStart = getStandardDate(entity.virtualCashConfig.effectiveDate || '');
  const todayStr = new Date().toISOString().substring(0, 10);
  const maxDate = endDate ? getStandardDate(endDate) : todayStr;

  const dateSet = new Set<string>();

  if (effectiveStart) dateSet.add(effectiveStart);

  for (const m of allMovements) {
    if (m.entityId !== entity.id) continue;
    const d = getStandardDate(m.date);
    if (effectiveStart && d < effectiveStart) continue;
    if (d <= maxDate) dateSet.add(d);
  }

  for (const ev of allEvents) {
    if (ev.entityId !== entity.id) continue;
    const d = getStandardDate(ev.date);
    if (effectiveStart && d < effectiveStart) continue;
    if (d <= maxDate) dateSet.add(d);
  }

  for (const p of allPots) {
    if (p.entityId !== entity.id) continue;
    const d = getStandardDate(p.effectiveDate);
    if (effectiveStart && d < effectiveStart) continue;
    if (d && d <= maxDate) dateSet.add(d);
  }

  if (maxDate >= effectiveStart) {
    dateSet.add(maxDate);
  }

  const minFilter = startDate ? getStandardDate(startDate) : null;
  const sortedDates = Array.from(dateSet)
    .filter(d => !!d && (!minFilter || d >= minFilter) && d <= maxDate)
    .sort();

  const points: CashAllocationTimelinePoint[] = [];
  const deficitPeriods: DeficitPeriod[] = [];
  let activeDeficit: DeficitPeriod | null = null;

  for (const d of sortedDates) {
    const snap = calculateEntityCashAllocation(
      entity,
      allMovements,
      allPots,
      allEvents,
      movementTypeConfigs,
      d,
      savebackPrograms
    );

    const potBalances: Record<string, number> = {};
    for (const ps of snap.pots) {
      potBalances[ps.pot.id] = ps.amount;
    }

    const isDeficit = snap.coverageDeficit > 0.005;
    points.push({
      date: d,
      actualCashBalance: snap.actualCashBalance,
      protectedCash: snap.protectedCash,
      freeCashRaw: snap.freeCashRaw,
      spendableCash: snap.spendableCash,
      coverageDeficit: snap.coverageDeficit,
      isDeficit,
      potBalances
    });

    if (isDeficit) {
      if (!activeDeficit) {
        activeDeficit = { startDate: d, endDate: d, maxDeficit: snap.coverageDeficit };
      } else {
        activeDeficit.endDate = d;
        if (snap.coverageDeficit > activeDeficit.maxDeficit) {
          activeDeficit.maxDeficit = snap.coverageDeficit;
        }
      }
    } else if (activeDeficit) {
      deficitPeriods.push(activeDeficit);
      activeDeficit = null;
    }
  }

  if (activeDeficit) {
    deficitPeriods.push(activeDeficit);
  }

  return { points, deficitPeriods };
}

/**
 * Valida una riallocazione virtuale atomica tra due comparti.
 * Impedisce prelievi da comparti dinamici superiori al loro saldo disponibile.
 * Permette l'incremento di una riserva fissa anche se genera un deficit (segnalandolo).
 */
export function validateReallocation(params: {
  sourcePotId: string | 'FREE_CASH';
  targetPotId: string | 'FREE_CASH';
  amount: number;
  summary: EntityCashAllocationSummary;
}): {
  valid: boolean;
  error?: string;
  willCreateDeficit: boolean;
  resultingFreeCashRaw: number;
  resultingDeficit: number;
} {
  const { sourcePotId, targetPotId, amount, summary } = params;
  const roundedAmt = roundMoney(amount);

  if (!isFinite(roundedAmt) || roundedAmt <= 0) {
    return {
      valid: false,
      error: "L'importo da riallocare deve essere maggiore di zero.",
      willCreateDeficit: false,
      resultingFreeCashRaw: summary.freeCashRaw,
      resultingDeficit: summary.coverageDeficit
    };
  }

  if (sourcePotId === targetPotId) {
    return {
      valid: false,
      error: 'Il comparto di origine e quello di destinazione devono essere diversi.',
      willCreateDeficit: false,
      resultingFreeCashRaw: summary.freeCashRaw,
      resultingDeficit: summary.coverageDeficit
    };
  }

  const sourceState = sourcePotId === 'FREE_CASH' ? null : summary.pots.find(p => p.pot.id === sourcePotId);
  const targetState = targetPotId === 'FREE_CASH' ? null : summary.pots.find(p => p.pot.id === targetPotId);

  if (sourcePotId !== 'FREE_CASH' && !sourceState) {
    return {
      valid: false,
      error: 'Comparto sorgente non trovato o archiviato.',
      willCreateDeficit: false,
      resultingFreeCashRaw: summary.freeCashRaw,
      resultingDeficit: summary.coverageDeficit
    };
  }

  if (targetPotId !== 'FREE_CASH' && !targetState) {
    return {
      valid: false,
      error: 'Comparto destinazione non trovato o archiviato.',
      willCreateDeficit: false,
      resultingFreeCashRaw: summary.freeCashRaw,
      resultingDeficit: summary.coverageDeficit
    };
  }

  // Dynamic pot sources cannot be overdrawn
  if (sourceState && sourceState.pot.type !== 'FIXED_RESERVE') {
    if (roundedAmt > roundMoney(sourceState.amount + 0.005)) {
      return {
        valid: false,
        error: `Importo superiore al saldo disponibile nel salvadanaio "${sourceState.pot.name}" (${sourceState.amount.toFixed(2)}).`,
        willCreateDeficit: false,
        resultingFreeCashRaw: summary.freeCashRaw,
        resultingDeficit: summary.coverageDeficit
      };
    }
  }

  // Calculate projected delta to ProtectedCash
  let protectedDelta = 0;
  if (sourcePotId === 'FREE_CASH' && targetPotId !== 'FREE_CASH') {
    protectedDelta = +roundedAmt;
  } else if (sourcePotId !== 'FREE_CASH' && targetPotId === 'FREE_CASH') {
    protectedDelta = -roundedAmt;
  } else {
    // Pot -> Pot (including Yield -> Fixed Reserve): net delta on total ProtectedCash is 0!
    protectedDelta = 0;
  }

  const resultingProtected = roundMoney(summary.protectedCash + protectedDelta);
  const resultingFreeCashRaw = roundMoney(summary.actualCashBalance - resultingProtected);
  const resultingDeficit = roundMoney(Math.max(0, -resultingFreeCashRaw));
  const willCreateDeficit = resultingDeficit > summary.coverageDeficit;

  return {
    valid: true,
    willCreateDeficit,
    resultingFreeCashRaw,
    resultingDeficit
  };
}

export type AllocationHistoryOrigin = 'EVENT' | 'AUTO_YIELD' | 'AUTO_PROJECT' | 'MANUAL';
export type AllocationHistoryOriginFilter = 'ALL' | 'EVENTS' | 'MOVEMENTS';

export interface AllocationHistoryEntry {
  id: string;
  origin: AllocationHistoryOrigin;
  isDerivedFromMovement: boolean;
  date: string; // normalized YYYY-MM-DD
  createdAt?: string;
  eventId?: string;
  eventType?: CashAllocationEvent['type'];
  movementId?: string;
  movementType?: NonTickerMovement['type'];
  sourcePotId?: string;
  targetPotId?: string;
  amount: number; // always >= 0
  signedDelta: number; // signed relative to filterPotId (or global pot impact when ALL)
  direction: 'IN' | 'OUT' | 'TRANSFER' | 'TARGET';
  notes?: string;
  deletable: boolean;
}

/**
 * Costruisce lo storico unificato e cronologico di tutte le variazioni sui salvadanai
 * di un'entità combinando:
 * 1) Tutti gli eventi persistiti in `cashAllocationEvents`
 * 2) Tutte le variazioni derivate dai movimenti reali (`AUTO_YIELD`, `AUTO_PROJECT`, `MANUAL`)
 *    presenti in `summary.movementResolutionMap`, evitando rigorosamente di duplicare
 *    le righe già coperte da un evento esplicito (`source === 'EVENT'`).
 */
export function buildEntityAllocationHistoryEntries(params: {
  entityId: string;
  events: CashAllocationEvent[];
  movements: NonTickerMovement[];
  summary: EntityCashAllocationSummary;
  filterPotId?: string;
  originFilter?: AllocationHistoryOriginFilter;
}): AllocationHistoryEntry[] {
  const {
    entityId,
    events,
    movements,
    summary,
    filterPotId = 'ALL',
    originFilter = 'ALL'
  } = params;

  const entries: AllocationHistoryEntry[] = [];

  const movementById = new Map<string, NonTickerMovement>();
  for (const m of movements) {
    if (m.entityId === entityId) {
      movementById.set(m.id, m);
    }
  }

  // 1. All persisted CashAllocationEvent rows for this entity
  for (const ev of events) {
    if (ev.entityId !== entityId) continue;
    const amt = roundMoney(Math.max(0, Number(ev.amount) || 0));
    const dStr = getStandardDate(ev.date);

    let direction: AllocationHistoryEntry['direction'] = 'TRANSFER';
    let signedDelta = 0;

    switch (ev.type) {
      case 'INITIAL_ALLOCATION':
      case 'ALLOCATE':
        direction = 'IN';
        signedDelta = amt;
        break;
      case 'RELEASE':
        direction = 'OUT';
        signedDelta = -amt;
        break;
      case 'TARGET_ADJUSTMENT':
        direction = 'TARGET';
        signedDelta = 0;
        break;
      case 'REALLOCATE':
        direction = 'TRANSFER';
        if (filterPotId !== 'ALL') {
          if (ev.targetPotId === filterPotId && ev.sourcePotId !== filterPotId) {
            signedDelta = amt;
          } else if (ev.sourcePotId === filterPotId && ev.targetPotId !== filterPotId) {
            signedDelta = -amt;
          }
        }
        break;
      case 'MOVEMENT_ALLOCATION':
      case 'YIELD_ALLOCATION': {
        const hasTargetPot = Boolean(ev.targetPotId && ev.targetPotId !== 'FREE_CASH');
        const hasSourcePot = Boolean(ev.sourcePotId && ev.sourcePotId !== 'FREE_CASH');
        if (hasTargetPot && !hasSourcePot) {
          direction = 'IN';
          signedDelta = amt;
        } else if (hasSourcePot && !hasTargetPot) {
          direction = 'OUT';
          signedDelta = -amt;
        } else {
          direction = 'TRANSFER';
          if (filterPotId !== 'ALL') {
            if (ev.targetPotId === filterPotId) signedDelta = amt;
            else if (ev.sourcePotId === filterPotId) signedDelta = -amt;
          }
        }
        break;
      }
    }

    const linkedMovement = ev.movementId ? movementById.get(ev.movementId) : undefined;
    entries.push({
      id: `ev::${ev.id}`,
      origin: 'EVENT',
      isDerivedFromMovement: false,
      date: dStr,
      createdAt: ev.createdAt,
      eventId: ev.id,
      eventType: ev.type,
      movementId: ev.movementId,
      movementType: linkedMovement?.type,
      sourcePotId: ev.sourcePotId,
      targetPotId: ev.targetPotId,
      amount: amt,
      signedDelta: roundMoney(signedDelta),
      direction,
      notes: ev.notes || linkedMovement?.notes,
      deletable: true
    });
  }

  // 2. Derived movement allocations (skip explicit EVENT entries to prevent duplicates)
  summary.movementResolutionMap.forEach((res, movementId) => {
    const mov = movementById.get(movementId);
    if (!mov) return;
    const dStr = getStandardDate(mov.date);

    res.allocations.forEach((alloc, idx) => {
      if (alloc.source === 'EVENT') return;
      const absAmt = roundMoney(Math.abs(alloc.amount));
      if (absAmt <= 0) return;

      const isIn = alloc.amount >= 0;
      const origin: AllocationHistoryOrigin =
        alloc.source === 'AUTO_YIELD'
          ? 'AUTO_YIELD'
          : alloc.source === 'AUTO_PROJECT'
          ? 'AUTO_PROJECT'
          : 'MANUAL';

      entries.push({
        id: `mov::${movementId}::${alloc.potId}::${idx}`,
        origin,
        isDerivedFromMovement: true,
        date: dStr,
        createdAt: undefined,
        movementId,
        movementType: mov.type,
        sourcePotId: isIn ? undefined : alloc.potId,
        targetPotId: isIn ? alloc.potId : undefined,
        amount: absAmt,
        signedDelta: isIn ? absAmt : -absAmt,
        direction: isIn ? 'IN' : 'OUT',
        notes: mov.notes,
        deletable: false
      });
    });
  });

  // 3. Filter by pot and origin
  const filtered = entries.filter(entry => {
    if (originFilter === 'EVENTS' && entry.isDerivedFromMovement) return false;
    if (originFilter === 'MOVEMENTS' && !entry.isDerivedFromMovement) return false;
    if (filterPotId === 'ALL') return true;
    return entry.sourcePotId === filterPotId || entry.targetPotId === filterPotId;
  });

  // 4. Sort newest first with deterministic tie-breaking
  filtered.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    const cCmp = (b.createdAt || '').localeCompare(a.createdAt || '');
    if (cCmp !== 0) return cCmp;
    return b.id.localeCompare(a.id);
  });

  return filtered;
}

