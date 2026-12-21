/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modulo complementare e indipendente: Monitor Saveback / Cashback configurabile.
 * Non contiene regole specifiche hardcoded per alcun broker/provider.
 * Mantiene rigorosamente distinti:
 * - Beneficio stimato (dalle spese idonee meno rimborsi)
 * - Beneficio effettivamente confermato (dai movimenti reward accreditati secondo causale/tipologia)
 * - Beneficio residuo ottenibile rispetto al massimale del periodo
 * - Riconciliazione in sola lettura con operazioni di acquisto nel portafoglio broker / ETF specifico
 *
 * Supporta inoltre la maturazione nel periodo N con accredito/investimento nel periodo N+1
 * (es. spese di aprile -> accredito e acquisto ETF a inizio maggio).
 */

import {
  NonTickerMovement,
  NonTickerMovementType,
  NonTickerMovementTypeConfig,
  SavebackProgramConfig,
  SavebackRoundingRule,
  Transaction,
  TransactionType
} from '../types.ts';
import { getStandardDate, isFlowInflow, isFlowOutflow } from './nonTickerFinance.ts';
import { roundMoney } from './cashAllocation.ts';

export type SavebackReconciliationStatus =
  | 'NOT_CONFIGURED'
  | 'WAITING_PAYOUT'
  | 'MATCH_EXACT'
  | 'MATCH_COVERED'
  | 'MISMATCH_LOW'
  | 'NOT_FOUND';

export interface SavebackPeriodSummary {
  periodKey: string; // e.g., '2026-05', '2026-Q2', '2026'
  label: string;
  startDate: string;
  endDate: string;
  payoutWindowStart: string;
  payoutWindowEnd: string;
  isAwaitingPayout: boolean;
  eligibleSpend: number;
  refundsSubtracted: number;
  excludedCount: number;
  estimatedBenefit: number;
  confirmedBenefit: number;
  confirmedDates: string[];
  remainingCap: number;
  capUtilizationPct: number;
  reconciledBrokerAmount: number | null;
  reconciledTxCount: number;
  reconciledTxDate: string | null;
  reconciledSymbol: string | null;
  reconciliationStatus: SavebackReconciliationStatus;
  /** Maintained for backward compatibility: true if MATCH_EXACT/MATCH_COVERED, false if MISMATCH_LOW/NOT_FOUND, else null */
  isReconciledWithBroker: boolean | null;
  eligibleMovementsCount: number;
  rewardMovementsCount: number;
}

export interface SavebackProgramReport {
  program: SavebackProgramConfig;
  periods: SavebackPeriodSummary[];
  currentPeriod: SavebackPeriodSummary | null;
  totalEstimated: number;
  totalConfirmed: number;
  totalEligibleSpend: number;
  matchedRewardMovementsTotal: number;
}

export function applySavebackRounding(value: number, rule: SavebackRoundingRule): number {
  if (!isFinite(value) || value <= 0) return 0;
  switch (rule) {
    case 'FLOOR_CENT':
      return Math.floor(value * 100 + 1e-9) / 100;
    case 'CEIL_CENT':
      return Math.ceil(value * 100 - 1e-9) / 100;
    case 'ROUND_CENT':
      return Math.round(value * 100) / 100;
    case 'FLOOR_EURO':
      return Math.floor(value + 1e-9);
    case 'NONE':
    default:
      return value;
  }
}

export function getPeriodKeyAndBounds(
  dateStr: string,
  periodicity: 'MONTHLY' | 'QUARTERLY' | 'YEARLY'
): { key: string; label: string; startDate: string; endDate: string } {
  const norm = getStandardDate(dateStr);
  const [yStr, mStr] = norm.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || 1;

  if (periodicity === 'YEARLY') {
    return {
      key: `${year}`,
      label: `${year}`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`
    };
  }

  if (periodicity === 'QUARTERLY') {
    const q = Math.floor((month - 1) / 3) + 1;
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const lastDay = new Date(year, endMonth, 0).getDate();
    return {
      key: `${year}-Q${q}`,
      label: `Q${q} ${year}`,
      startDate: `${year}-${String(startMonth).padStart(2, '0')}-01`,
      endDate: `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    };
  }

  // MONTHLY
  const lastDay = new Date(year, month, 0).getDate();
  return {
    key: `${year}-${String(month).padStart(2, '0')}`,
    label: `${String(month).padStart(2, '0')}/${year}`,
    startDate: `${year}-${String(month).padStart(2, '0')}-01`,
    endDate: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  };
}

function shiftPeriodStartDate(
  startDate: string,
  periodicity: 'MONTHLY' | 'QUARTERLY' | 'YEARLY',
  deltaPeriods: number
): string {
  const [yStr, mStr] = startDate.split('-');
  const year = Number(yStr);
  const monthIdx = (Number(mStr) || 1) - 1;
  const monthStep = periodicity === 'YEARLY' ? 12 : periodicity === 'QUARTERLY' ? 3 : 1;
  const shifted = new Date(year, monthIdx + deltaPeriods * monthStep, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-01`;
}

function getPayoutWindow(
  bounds: { startDate: string; endDate: string },
  periodicity: 'MONTHLY' | 'QUARTERLY' | 'YEARLY',
  payoutTiming: 'SAME_PERIOD' | 'NEXT_PERIOD',
  payoutDayStart?: number
): { start: string; end: string } {
  if (payoutTiming !== 'NEXT_PERIOD') {
    return { start: bounds.startDate, end: bounds.endDate };
  }
  const nextStartIso = shiftPeriodStartDate(bounds.startDate, periodicity, 1);
  const nextBounds = getPeriodKeyAndBounds(nextStartIso, periodicity);
  const day =
    payoutDayStart && payoutDayStart >= 1 && payoutDayStart <= 28
      ? Math.floor(payoutDayStart)
      : 1;
  const [ny, nm] = nextBounds.startDate.split('-');
  const clampedStart = `${ny}-${nm}-${String(day).padStart(2, '0')}`;
  return { start: clampedStart, end: nextBounds.endDate };
}

/**
 * Helper riutilizzabile anche in UI per verificare se un movimento corrisponde
 * alla regola di riconoscimento accrediti (tipologia + eventuali parole chiave in causale/note).
 */
export function doesMovementMatchSavebackReward(
  movement: NonTickerMovement,
  program: Pick<SavebackProgramConfig, 'rewardMovementTypes' | 'rewardNoteKeywords'>,
  movementTypeConfigs?: NonTickerMovementTypeConfig[]
): boolean {
  if (!isFlowInflow(movement.type, movementTypeConfigs)) return false;

  const rewardTypes =
    program.rewardMovementTypes && program.rewardMovementTypes.length > 0
      ? program.rewardMovementTypes
      : [NonTickerMovementType.CASHBACK];
  if (!rewardTypes.includes(movement.type)) return false;

  const keywords = (program.rewardNoteKeywords || [])
    .map(k => k.trim().toLowerCase())
    .filter(Boolean);
  if (keywords.length > 0) {
    const notesLower = (movement.notes || '').toLowerCase();
    return keywords.some(kw => notesLower.includes(kw));
  }
  return true;
}

export function evaluateSavebackProgram(
  program: SavebackProgramConfig,
  movements: NonTickerMovement[],
  brokerTransactions: Transaction[] = [],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  referenceDateStr?: string
): SavebackProgramReport {
  const refDate = referenceDateStr
    ? getStandardDate(referenceDateStr)
    : new Date().toISOString().substring(0, 10);

  const activeFrom = getStandardDate(program.activeFrom || '0000-01-01');
  const activeTo = program.activeTo ? getStandardDate(program.activeTo) : null;
  const payoutTiming: 'SAME_PERIOD' | 'NEXT_PERIOD' = program.payoutTiming || 'SAME_PERIOD';

  const currentBounds = getPeriodKeyAndBounds(refDate, program.periodicity);
  const excludedKeywords = (program.excludedNoteKeywords || [])
    .map(k => k.trim().toLowerCase())
    .filter(Boolean);
  const eligibleTypes = new Set(program.eligibleMovementTypes || []);

  // Extend the reward read cutoff to include the payout window after activeTo
  const maxRewardDate = activeTo
    ? getPayoutWindow(
        getPeriodKeyAndBounds(activeTo, program.periodicity),
        program.periodicity,
        payoutTiming,
        program.payoutDayStart
      ).end
    : null;

  const periodBuckets = new Map<
    string,
    {
      bounds: { key: string; label: string; startDate: string; endDate: string };
      eligibleSpend: number;
      refundsSubtracted: number;
      excludedCount: number;
      rawEstimated: number;
      confirmedBenefit: number;
      confirmedDates: string[];
      eligibleMovementsCount: number;
      rewardMovementsCount: number;
    }
  >();

  const ensureBucket = (dStr: string) => {
    const b = getPeriodKeyAndBounds(dStr, program.periodicity);
    let bucket = periodBuckets.get(b.key);
    if (!bucket) {
      bucket = {
        bounds: b,
        eligibleSpend: 0,
        refundsSubtracted: 0,
        excludedCount: 0,
        rawEstimated: 0,
        confirmedBenefit: 0,
        confirmedDates: [],
        eligibleMovementsCount: 0,
        rewardMovementsCount: 0
      };
      periodBuckets.set(b.key, bucket);
    }
    return bucket;
  };

  // Ensure current active period exists (only if within [activeFrom, activeTo])
  if (currentBounds.endDate >= activeFrom && (!activeTo || currentBounds.startDate <= activeTo)) {
    ensureBucket(refDate);
  }

  const relevantMovements = movements
    .filter(m => m.entityId === program.entityId)
    .filter(m => getStandardDate(m.date) >= activeFrom)
    .sort((a, b) => getStandardDate(a.date).localeCompare(getStandardDate(b.date)));

  let matchedRewardMovementsTotal = 0;

  for (const m of relevantMovements) {
    const dStr = getStandardDate(m.date);
    const notesLower = (m.notes || '').toLowerCase();
    const isExcluded = excludedKeywords.some(kw => notesLower.includes(kw));

    // 1. Confirmed reward movements (respecting reward types, keywords, and payoutTiming)
    if (doesMovementMatchSavebackReward(m, program, movementTypeConfigs)) {
      if (maxRewardDate && dStr > maxRewardDate) {
        continue;
      }

      let targetDateForBucket = dStr;
      if (payoutTiming === 'NEXT_PERIOD') {
        const thisBounds = getPeriodKeyAndBounds(dStr, program.periodicity);
        const prevStartIso = shiftPeriodStartDate(thisBounds.startDate, program.periodicity, -1);
        const prevBounds = getPeriodKeyAndBounds(prevStartIso, program.periodicity);
        // Attribute back to the previous earning period ONLY if that period overlaps the program window.
        // Otherwise the reward belongs to a period outside this program (e.g. previous program before activeFrom).
        if (prevBounds.endDate >= activeFrom && (!activeTo || prevBounds.startDate <= activeTo)) {
          targetDateForBucket = prevStartIso;
        } else {
          continue;
        }
      } else if (activeTo && dStr > activeTo) {
        continue;
      }

      const bucket = ensureBucket(targetDateForBucket);
      const amt = roundMoney(Math.abs(Number(m.amount) || 0));
      bucket.confirmedBenefit = roundMoney(bucket.confirmedBenefit + amt);
      bucket.rewardMovementsCount += 1;
      if (!bucket.confirmedDates.includes(dStr)) {
        bucket.confirmedDates.push(dStr);
      }
      matchedRewardMovementsTotal += 1;
      continue;
    }

    // Spending and refunds strictly respect [activeFrom, activeTo]
    if (activeTo && dStr > activeTo) {
      continue;
    }

    // 2. Eligible spending outflows
    const roundingScope: 'PER_PERIOD' | 'PER_TX' = program.roundingScope || 'PER_PERIOD';
    if (eligibleTypes.has(m.type) && isFlowOutflow(m.type, movementTypeConfigs)) {
      const bucket = ensureBucket(dStr);
      const amt = Math.abs(Number(m.amount) || 0);
      if (isExcluded) {
        bucket.excludedCount += 1;
        continue;
      }
      if (program.minEligibleSpendPerTx && amt < program.minEligibleSpendPerTx) {
        bucket.excludedCount += 1;
        continue;
      }
      bucket.eligibleSpend = roundMoney(bucket.eligibleSpend + amt);
      const exactTxBenefit = amt * (program.ratePct / 100);
      const txBenefit =
        roundingScope === 'PER_TX'
          ? applySavebackRounding(exactTxBenefit, program.roundingRule)
          : exactTxBenefit;
      bucket.rawEstimated += txBenefit;
      bucket.eligibleMovementsCount += 1;
      continue;
    }

    // 3. Refunds: subtract from eligible spend and estimated benefit
    const isRefund =
      isFlowInflow(m.type, movementTypeConfigs) &&
      (notesLower.includes('refund') ||
        notesLower.includes('rimborso') ||
        notesLower.includes('storno') ||
        (m.importMetadata?.rawType || '').toString().toUpperCase().includes('REFUND'));

    if (isRefund) {
      const bucket = ensureBucket(dStr);
      const amt = Math.abs(Number(m.amount) || 0);
      bucket.refundsSubtracted = roundMoney(bucket.refundsSubtracted + amt);
      bucket.eligibleSpend = roundMoney(Math.max(0, bucket.eligibleSpend - amt));
      const exactTxBenefit = amt * (program.ratePct / 100);
      const txBenefit =
        roundingScope === 'PER_TX'
          ? applySavebackRounding(exactTxBenefit, program.roundingRule)
          : exactTxBenefit;
      bucket.rawEstimated = Math.max(0, bucket.rawEstimated - txBenefit);
    }
  }

  const normalizedFilterSymbol = program.reconciledSymbol
    ? program.reconciledSymbol.trim().toUpperCase()
    : null;
  const roundingScope: 'PER_PERIOD' | 'PER_TX' = program.roundingScope || 'PER_PERIOD';

  const periods: SavebackPeriodSummary[] = Array.from(periodBuckets.values())
    .sort((a, b) => b.bounds.key.localeCompare(a.bounds.key))
    .map(b => {
      const cap = Math.max(0, Number(program.capPerPeriod) || 0);
      const rawForPeriod = Math.max(0, b.rawEstimated);
      // Apply rounding rule to period total when roundingScope === 'PER_PERIOD'.
      // For 'NONE', truncate to 2 decimals instead of rounding half-up (so e.g. 14.9959 -> 14.99, 14.8978 -> 14.89).
      const roundedEstimate =
        roundingScope === 'PER_TX'
          ? program.roundingRule === 'NONE'
            ? applySavebackRounding(rawForPeriod, 'FLOOR_CENT')
            : roundMoney(rawForPeriod)
          : program.roundingRule === 'NONE'
            ? applySavebackRounding(rawForPeriod, 'FLOOR_CENT')
            : applySavebackRounding(rawForPeriod, program.roundingRule);
      const estimatedBenefit = roundMoney(Math.min(cap > 0 ? cap : Infinity, Math.max(0, roundedEstimate)));
      const confirmedBenefit = roundMoney(b.confirmedBenefit);
      const effectiveUsed = Math.max(estimatedBenefit, confirmedBenefit);
      const remainingCap = cap > 0 ? roundMoney(Math.max(0, cap - effectiveUsed)) : 0;
      const capUtilizationPct = cap > 0 ? roundMoney(Math.min(100, (effectiveUsed / cap) * 100)) : 0;

      const payoutWindow = getPayoutWindow(
        b.bounds,
        program.periodicity,
        payoutTiming,
        program.payoutDayStart
      );

      // An earning period is awaiting payout when the payout window hasn't closed yet and no credit was confirmed
      const isAwaitingPayout =
        confirmedBenefit <= 0 &&
        (payoutTiming === 'NEXT_PERIOD'
          ? refDate < payoutWindow.start || (refDate <= payoutWindow.end && b.bounds.endDate >= refDate)
          : b.bounds.endDate >= refDate);

      // Strict read-only broker portfolio/ETF reconciliation
      let reconciledBrokerAmount: number | null = null;
      let reconciledTxCount = 0;
      let reconciledTxDate: string | null = null;
      let reconciliationStatus: SavebackReconciliationStatus = 'NOT_CONFIGURED';
      let isReconciledWithBroker: boolean | null = null;

      if (program.destination === 'REINVESTED_PORTFOLIO' && program.reconciledPortfolioId) {
        const buysInWindow = brokerTransactions
          .filter(tx => {
            if (tx.portfolioId !== program.reconciledPortfolioId) return false;
            if (tx.type !== TransactionType.BUY) return false;
            if (normalizedFilterSymbol && tx.symbol.toUpperCase() !== normalizedFilterSymbol) {
              return false;
            }
            const td = getStandardDate(tx.date);
            return td >= payoutWindow.start && td <= payoutWindow.end;
          })
          .sort((a, c) => getStandardDate(a.date).localeCompare(getStandardDate(c.date)));

        reconciledTxCount = buysInWindow.length;
        reconciledBrokerAmount = roundMoney(
          buysInWindow.reduce((sum, tx) => sum + (Number(tx.qty) || 0) * (Number(tx.price) || 0), 0)
        );

        const targetAmount = confirmedBenefit;
        if (targetAmount <= 0) {
          reconciliationStatus = isAwaitingPayout ? 'WAITING_PAYOUT' : 'NOT_FOUND';
          isReconciledWithBroker = null;
        } else {
          // Prefer exact single-transaction match (e.g., separate Saveback buy alongside monthly PAC)
          const exactTx = buysInWindow.find(tx => {
            const val = roundMoney((Number(tx.qty) || 0) * (Number(tx.price) || 0));
            return Math.abs(val - targetAmount) <= 0.1;
          });

          if (exactTx) {
            reconciledBrokerAmount = roundMoney((Number(exactTx.qty) || 0) * (Number(exactTx.price) || 0));
            reconciledTxDate = getStandardDate(exactTx.date);
            reconciledTxCount = 1;
            reconciliationStatus = 'MATCH_EXACT';
            isReconciledWithBroker = true;
          } else if (reconciledBrokerAmount >= roundMoney(targetAmount - 0.1)) {
            reconciledTxDate = buysInWindow[0] ? getStandardDate(buysInWindow[0].date) : null;
            reconciliationStatus = 'MATCH_COVERED';
            isReconciledWithBroker = true;
          } else if (buysInWindow.length > 0) {
            reconciledTxDate = getStandardDate(buysInWindow[0].date);
            reconciliationStatus = 'MISMATCH_LOW';
            isReconciledWithBroker = false;
          } else {
            reconciliationStatus = refDate <= payoutWindow.end ? 'WAITING_PAYOUT' : 'NOT_FOUND';
            isReconciledWithBroker = false;
          }
        }
      }

      return {
        periodKey: b.bounds.key,
        label: b.bounds.label,
        startDate: b.bounds.startDate,
        endDate: b.bounds.endDate,
        payoutWindowStart: payoutWindow.start,
        payoutWindowEnd: payoutWindow.end,
        isAwaitingPayout,
        eligibleSpend: b.eligibleSpend,
        refundsSubtracted: b.refundsSubtracted,
        excludedCount: b.excludedCount,
        estimatedBenefit,
        confirmedBenefit,
        confirmedDates: b.confirmedDates.sort(),
        remainingCap,
        capUtilizationPct,
        reconciledBrokerAmount,
        reconciledTxCount,
        reconciledTxDate,
        reconciledSymbol: normalizedFilterSymbol,
        reconciliationStatus,
        isReconciledWithBroker,
        eligibleMovementsCount: b.eligibleMovementsCount,
        rewardMovementsCount: b.rewardMovementsCount
      };
    });

  const currentPeriod = periods.find(p => p.periodKey === currentBounds.key) || periods[0] || null;
  const totalEstimated = roundMoney(periods.reduce((s, p) => s + p.estimatedBenefit, 0));
  const totalConfirmed = roundMoney(periods.reduce((s, p) => s + p.confirmedBenefit, 0));
  const totalEligibleSpend = roundMoney(periods.reduce((s, p) => s + p.eligibleSpend, 0));

  return {
    program,
    periods,
    currentPeriod,
    totalEstimated,
    totalConfirmed,
    totalEligibleSpend,
    matchedRewardMovementsTotal
  };
}
