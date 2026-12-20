/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modulo complementare e indipendente: Monitor Saveback / Cashback configurabile.
 * Non contiene regole specifiche hardcoded per alcun broker/provider.
 * Mantiene rigorosamente distinti:
 * - Beneficio stimato (dalle spese idonee meno rimborsi)
 * - Beneficio effettivamente confermato (dai movimenti reward accreditati)
 * - Beneficio residuo ottenibile rispetto al massimale del periodo
 * - Riconciliazione opzionale con operazioni di acquisto nel portafoglio broker
 */

import {
  NonTickerMovement,
  NonTickerMovementType,
  SavebackProgramConfig,
  SavebackRoundingRule,
  Transaction,
  TransactionType
} from '../types.ts';
import { getStandardDate, isFlowInflow, isFlowOutflow } from './nonTickerFinance.ts';
import { roundMoney } from './cashAllocation.ts';
import { NonTickerMovementTypeConfig } from '../types.ts';

export interface SavebackPeriodSummary {
  periodKey: string; // e.g., '2026-05', '2026-Q2', '2026'
  label: string;
  startDate: string;
  endDate: string;
  eligibleSpend: number;
  refundsSubtracted: number;
  excludedCount: number;
  estimatedBenefit: number;
  confirmedBenefit: number;
  remainingCap: number;
  capUtilizationPct: number;
  reconciledBrokerAmount: number | null;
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

export function evaluateSavebackProgram(
  program: SavebackProgramConfig,
  movements: NonTickerMovement[],
  brokerTransactions: Transaction[] = [],
  movementTypeConfigs?: NonTickerMovementTypeConfig[],
  referenceDateStr?: string
): SavebackProgramReport {
  const refDate = referenceDateStr ? getStandardDate(referenceDateStr) : new Date().toISOString().substring(0, 10);
  const currentBounds = getPeriodKeyAndBounds(refDate, program.periodicity);

  const activeFrom = getStandardDate(program.activeFrom || '0000-01-01');
  const excludedKeywords = (program.excludedNoteKeywords || [])
    .map(k => k.trim().toLowerCase())
    .filter(Boolean);
  const rewardTypes =
    program.rewardMovementTypes && program.rewardMovementTypes.length > 0
      ? program.rewardMovementTypes
      : [NonTickerMovementType.CASHBACK];
  const eligibleTypes = new Set(program.eligibleMovementTypes || []);

  const periodBuckets = new Map<
    string,
    {
      bounds: { key: string; label: string; startDate: string; endDate: string };
      eligibleSpend: number;
      refundsSubtracted: number;
      excludedCount: number;
      rawEstimated: number;
      confirmedBenefit: number;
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
        eligibleMovementsCount: 0,
        rewardMovementsCount: 0
      };
      periodBuckets.set(b.key, bucket);
    }
    return bucket;
  };

  // Ensure current period always exists
  if (currentBounds.endDate >= activeFrom) {
    ensureBucket(refDate);
  }

  const relevantMovements = movements
    .filter(m => m.entityId === program.entityId)
    .filter(m => getStandardDate(m.date) >= activeFrom)
    .sort((a, b) => getStandardDate(a.date).localeCompare(getStandardDate(b.date)));

  for (const m of relevantMovements) {
    const dStr = getStandardDate(m.date);
    const notesLower = (m.notes || '').toLowerCase();
    const isExcluded = excludedKeywords.some(kw => notesLower.includes(kw));

    // Reward movements (confirmed credits)
    if (rewardTypes.includes(m.type) && isFlowInflow(m.type, movementTypeConfigs)) {
      const bucket = ensureBucket(dStr);
      const amt = roundMoney(Math.abs(Number(m.amount) || 0));
      bucket.confirmedBenefit = roundMoney(bucket.confirmedBenefit + amt);
      bucket.rewardMovementsCount += 1;
      continue;
    }

    // Eligible spending outflows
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
      const txBenefit = applySavebackRounding(amt * (program.ratePct / 100), program.roundingRule);
      bucket.rawEstimated += txBenefit;
      bucket.eligibleMovementsCount += 1;
      continue;
    }

    // Refunds: subtract from eligible spend and estimated benefit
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
      const txBenefit = applySavebackRounding(amt * (program.ratePct / 100), program.roundingRule);
      bucket.rawEstimated = Math.max(0, bucket.rawEstimated - txBenefit);
    }
  }

  const periods: SavebackPeriodSummary[] = Array.from(periodBuckets.values())
    .sort((a, b) => b.bounds.key.localeCompare(a.bounds.key))
    .map(b => {
      const cap = Math.max(0, Number(program.capPerPeriod) || 0);
      const estimatedBenefit = roundMoney(Math.min(cap > 0 ? cap : Infinity, Math.max(0, b.rawEstimated)));
      const confirmedBenefit = roundMoney(b.confirmedBenefit);
      const effectiveUsed = Math.max(estimatedBenefit, confirmedBenefit);
      const remainingCap = cap > 0 ? roundMoney(Math.max(0, cap - effectiveUsed)) : 0;
      const capUtilizationPct = cap > 0 ? roundMoney(Math.min(100, (effectiveUsed / cap) * 100)) : 0;

      // Optional broker portfolio reconciliation when destination === 'REINVESTED_PORTFOLIO'
      let reconciledBrokerAmount: number | null = null;
      let isReconciledWithBroker: boolean | null = null;
      if (program.destination === 'REINVESTED_PORTFOLIO' && program.reconciledPortfolioId) {
        const buysInPeriod = brokerTransactions.filter(tx => {
          if (tx.portfolioId !== program.reconciledPortfolioId) return false;
          if (tx.type !== TransactionType.BUY) return false;
          const td = getStandardDate(tx.date);
          return td >= b.bounds.startDate && td <= b.bounds.endDate;
        });
        reconciledBrokerAmount = roundMoney(
          buysInPeriod.reduce((sum, tx) => sum + (Number(tx.qty) || 0) * (Number(tx.price) || 0), 0)
        );
        if (confirmedBenefit > 0) {
          isReconciledWithBroker = reconciledBrokerAmount >= roundMoney(confirmedBenefit - 0.05);
        } else {
          isReconciledWithBroker = null;
        }
      }

      return {
        periodKey: b.bounds.key,
        label: b.bounds.label,
        startDate: b.bounds.startDate,
        endDate: b.bounds.endDate,
        eligibleSpend: b.eligibleSpend,
        refundsSubtracted: b.refundsSubtracted,
        excludedCount: b.excludedCount,
        estimatedBenefit,
        confirmedBenefit,
        remainingCap,
        capUtilizationPct,
        reconciledBrokerAmount,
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
    totalEligibleSpend
  };
}
