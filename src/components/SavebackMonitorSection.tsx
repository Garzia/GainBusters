/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modulo UI complementare e separato: Monitor Saveback / Cashback configurabile.
 * Non contiene alcuna regola specifica di broker hardcoded.
 *
 * Principi di ergonomia cognitiva:
 * - Configurazione modificabile in qualsiasi momento, con data di inizio e fine opzionale.
 * - Distinzione visiva netta tra:
 *     • Stimato (calcolato dalle spese idonee × aliquota %)
 *     • Confermato (accrediti reali riconosciuti dalla causale/tipologia indicata)
 *     • Verifica ETF (riscontro in sola lettura nel portafoglio/ticker indicato)
 * - Supporto nativo per maturazione nel mese N e accredito/investimento nel mese N+1.
 * - Collegamento al portafoglio/ETF rigorosamente in sola lettura: non modifica
 *   né transazioni né calcoli della dashboard per ticker.
 */

import React, { useMemo, useState } from 'react';
import {
  Gift,
  Plus,
  Edit,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ChevronDown,
  ChevronUp,
  X,
  Info,
  ShieldCheck
} from 'lucide-react';
import {
  CashPot,
  DBState,
  NonTickerEntity,
  NonTickerMovement,
  NonTickerMovementType,
  NonTickerMovementTypeConfig,
  Portfolio,
  SavebackProgramConfig,
  SavebackRoundingRule,
  TransactionType
} from '../types.ts';
import {
  SavebackPeriodSummary,
  doesMovementMatchSavebackReward,
  evaluateSavebackProgram
} from '../utils/savebackMonitor.ts';
import { generateCashId } from '../utils/cashAllocation.ts';
import { formatCurrency } from '../App.tsx';
import { formatDateString } from '../utils.ts';
import { ModalPortal } from './ModalPortal.tsx';

interface SavebackMonitorSectionProps {
  db: DBState;
  entities: NonTickerEntity[];
  movements: NonTickerMovement[];
  movementTypeConfigs: NonTickerMovementTypeConfig[];
  selectedEntityId: string;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  lang: string;
}

const getPeriodicityLabel = (p: SavebackProgramConfig['periodicity']) => {
  switch (p) {
    case 'MONTHLY':
      return 'mese';
    case 'QUARTERLY':
      return 'trimestre';
    case 'YEARLY':
      return 'anno';
  }
};

export const SavebackMonitorSection: React.FC<SavebackMonitorSectionProps> = ({
  db,
  entities,
  movements,
  movementTypeConfigs,
  selectedEntityId,
  onSaveDb,
  lang
}) => {
  const [expanded, setExpanded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);

  const programs = useMemo(() => {
    const all = db.savebackPrograms || [];
    if (selectedEntityId === 'ALL') return all;
    return all.filter(p => p.entityId === selectedEntityId);
  }, [db.savebackPrograms, selectedEntityId]);

  const portfolios: Portfolio[] = db.portfolios || [];
  const brokerTxs = db.transactions || [];
  const cashPots: CashPot[] = db.cashPots || [];
  const todayStr = new Date().toISOString().substring(0, 10);

  const reports = useMemo(
    () =>
      programs.map(p =>
        evaluateSavebackProgram(p, movements, brokerTxs, movementTypeConfigs)
      ),
    [programs, movements, brokerTxs, movementTypeConfigs]
  );

  // Form states
  const defaultEntity = selectedEntityId !== 'ALL' ? selectedEntityId : entities[0]?.id || '';
  const [entityId, setEntityId] = useState(defaultEntity);
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [ratePct, setRatePct] = useState('1');
  const [capPerPeriod, setCapPerPeriod] = useState('15');
  const [periodicity, setPeriodicity] = useState<'MONTHLY' | 'QUARTERLY' | 'YEARLY'>('MONTHLY');
  const [roundingRule, setRoundingRule] = useState<SavebackRoundingRule>('FLOOR_CENT');
  const [roundingScope, setRoundingScope] = useState<'PER_PERIOD' | 'PER_TX'>('PER_PERIOD');
  const [eligibleTypes, setEligibleTypes] = useState<string[]>([NonTickerMovementType.CARD_SPEND]);
  const [rewardTypes, setRewardTypes] = useState<string[]>([NonTickerMovementType.CASHBACK]);
  const [rewardKeywords, setRewardKeywords] = useState('');
  const [payoutTiming, setPayoutTiming] = useState<'SAME_PERIOD' | 'NEXT_PERIOD'>('NEXT_PERIOD');
  const [payoutDayStart, setPayoutDayStart] = useState('2');
  const [destination, setDestination] = useState<'REINVESTED_PORTFOLIO' | 'FREE_CASH' | 'POT'>('REINVESTED_PORTFOLIO');
  const [reconciledPortfolioId, setReconciledPortfolioId] = useState('');
  const [reconciledSymbol, setReconciledSymbol] = useState('');
  const [destinationPotId, setDestinationPotId] = useState('');
  const [excludedKeywords, setExcludedKeywords] = useState('');
  const [eligibilityNote, setEligibilityNote] = useState('');
  const [activeFrom, setActiveFrom] = useState(new Date().toISOString().substring(0, 7) + '-01');
  const [activeTo, setActiveTo] = useState('');

  const openCreateForm = () => {
    setEditingProgramId(null);
    setEntityId(defaultEntity);
    setName('');
    setIsActive(true);
    setRatePct('1');
    setCapPerPeriod('15');
    setPeriodicity('MONTHLY');
    setRoundingRule('FLOOR_CENT');
    setRoundingScope('PER_PERIOD');
    setEligibleTypes([NonTickerMovementType.CARD_SPEND]);
    setRewardTypes([NonTickerMovementType.CASHBACK]);
    setRewardKeywords('');
    setPayoutTiming('NEXT_PERIOD');
    setPayoutDayStart('2');
    setDestination('REINVESTED_PORTFOLIO');
    setReconciledPortfolioId('');
    setReconciledSymbol('');
    setDestinationPotId('');
    setExcludedKeywords('');
    setEligibilityNote('');
    setActiveFrom(new Date().toISOString().substring(0, 7) + '-01');
    setActiveTo('');
    setFormOpen(true);
  };

  const openEditForm = (p: SavebackProgramConfig) => {
    setEditingProgramId(p.id);
    setEntityId(p.entityId);
    setName(p.name);
    setIsActive(p.isActive !== false);
    setRatePct(String(p.ratePct));
    setCapPerPeriod(String(p.capPerPeriod));
    setPeriodicity(p.periodicity);
    setRoundingRule(p.roundingRule);
    setRoundingScope(p.roundingScope || 'PER_PERIOD');
    setEligibleTypes(p.eligibleMovementTypes?.length ? p.eligibleMovementTypes : [NonTickerMovementType.CARD_SPEND]);
    setRewardTypes(p.rewardMovementTypes?.length ? p.rewardMovementTypes : [NonTickerMovementType.CASHBACK]);
    setRewardKeywords((p.rewardNoteKeywords || []).join(', '));
    setPayoutTiming(p.payoutTiming || 'SAME_PERIOD');
    setPayoutDayStart(p.payoutDayStart ? String(p.payoutDayStart) : '1');
    setDestination(p.destination);
    setReconciledPortfolioId(p.reconciledPortfolioId || '');
    setReconciledSymbol(p.reconciledSymbol || '');
    setDestinationPotId(p.destinationPotId || '');
    setExcludedKeywords((p.excludedNoteKeywords || []).join(', '));
    setEligibilityNote(p.eligibilityConditionNote || '');
    setActiveFrom(p.activeFrom || '');
    setActiveTo(p.activeTo || '');
    setFormOpen(true);
  };

  // Unique tickers strictly from selected portfolio (read-only lookup)
  const portfolioTickers = useMemo(() => {
    if (!reconciledPortfolioId) return [];
    const set = new Set<string>();
    for (const tx of brokerTxs) {
      if (tx.portfolioId === reconciledPortfolioId && tx.type === TransactionType.BUY && tx.symbol) {
        set.add(tx.symbol.trim().toUpperCase());
      }
    }
    return Array.from(set).sort();
  }, [brokerTxs, reconciledPortfolioId]);

  // Live preview: how many existing movements on this entity match the reward rule
  const previewMatchedRewardsCount = useMemo(() => {
    const targetEnt = entityId || defaultEntity;
    if (!targetEnt) return 0;
    const kwList = rewardKeywords
      .split(',')
      .map(k => k.trim())
      .filter(Boolean);
    const rule = {
      rewardMovementTypes: rewardTypes.length > 0 ? rewardTypes : [NonTickerMovementType.CASHBACK],
      rewardNoteKeywords: kwList
    };
    return movements.filter(
      m => m.entityId === targetEnt && doesMovementMatchSavebackReward(m, rule, movementTypeConfigs)
    ).length;
  }, [entityId, defaultEntity, rewardTypes, rewardKeywords, movements, movementTypeConfigs]);

  const handleSaveProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEnt = entityId || defaultEntity;
    if (!targetEnt || !name.trim()) return;

    const existing = editingProgramId
      ? (db.savebackPrograms || []).find(p => p.id === editingProgramId)
      : undefined;

    const parsedDay = Math.min(28, Math.max(1, parseInt(payoutDayStart, 10) || 1));
    const parsedActiveTo = activeTo.trim() ? activeTo.trim() : undefined;

    const payload: SavebackProgramConfig = {
      id: existing ? existing.id : generateCashId('sb'),
      entityId: targetEnt,
      name: name.trim(),
      ratePct: Math.max(0, parseFloat(ratePct.replace(',', '.')) || 0),
      capPerPeriod: Math.max(0, parseFloat(capPerPeriod.replace(',', '.')) || 0),
      periodicity,
      eligibleMovementTypes: eligibleTypes.length > 0 ? eligibleTypes : [NonTickerMovementType.CARD_SPEND],
      rewardMovementTypes: rewardTypes.length > 0 ? rewardTypes : [NonTickerMovementType.CASHBACK],
      rewardNoteKeywords: rewardKeywords
        .split(',')
        .map(k => k.trim())
        .filter(Boolean),
      payoutTiming,
      payoutDayStart: payoutTiming === 'NEXT_PERIOD' ? parsedDay : undefined,
      roundingRule,
      roundingScope,
      eligibilityConditionNote: eligibilityNote.trim() || undefined,
      excludedNoteKeywords: excludedKeywords
        .split(',')
        .map(k => k.trim())
        .filter(Boolean),
      destination,
      reconciledPortfolioId:
        destination === 'REINVESTED_PORTFOLIO' ? reconciledPortfolioId || undefined : undefined,
      reconciledSymbol:
        destination === 'REINVESTED_PORTFOLIO' && reconciledPortfolioId && reconciledSymbol.trim()
          ? reconciledSymbol.trim().toUpperCase()
          : undefined,
      destinationPotId: destination === 'POT' ? destinationPotId || undefined : undefined,
      activeFrom,
      activeTo: parsedActiveTo && parsedActiveTo >= activeFrom ? parsedActiveTo : undefined,
      isActive,
      createdAt: existing ? existing.createdAt : new Date().toISOString()
    };

    const nextPrograms = existing
      ? (db.savebackPrograms || []).map(p => (p.id === existing.id ? payload : p))
      : [...(db.savebackPrograms || []), payload];

    await onSaveDb({
      ...db,
      savebackPrograms: nextPrograms
    });
    setFormOpen(false);
    setEditingProgramId(null);
    setExpanded(true);
  };

  const handleDeleteProgram = async (id: string) => {
    await onSaveDb({
      ...db,
      savebackPrograms: (db.savebackPrograms || []).filter(p => p.id !== id)
    });
  };

  const outflowTypes = movementTypeConfigs.filter(c => c.direction === 'OUTFLOW');
  const inflowTypes = movementTypeConfigs.filter(c => c.direction === 'INFLOW');

  const renderReconciliationCell = (p: SavebackPeriodSummary, cur: string) => {
    switch (p.reconciliationStatus) {
      case 'MATCH_EXACT':
        return (
          <div className="flex flex-col items-end gap-0.5">
            <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px] font-bold">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span>Esatto</span>
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {formatCurrency(p.reconciledBrokerAmount || 0, cur)}
              {p.reconciledSymbol ? ` · ${p.reconciledSymbol}` : ''}
              {p.reconciledTxDate ? ` (${formatDateString(p.reconciledTxDate, lang)})` : ''}
            </span>
          </div>
        );
      case 'MATCH_COVERED':
        return (
          <div className="flex flex-col items-end gap-0.5">
            <span
              className="inline-flex items-center gap-1 text-sky-400 text-[10px] font-bold"
              title="L'importo confermato è coperto dagli acquisti effettuati nella finestra sul portafoglio/ETF selezionato."
            >
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span>Incluso in acquisti</span>
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {formatCurrency(p.reconciledBrokerAmount || 0, cur)} ({p.reconciledTxCount} op.)
              {p.reconciledSymbol ? ` · ${p.reconciledSymbol}` : ''}
            </span>
          </div>
        );
      case 'MISMATCH_LOW':
        return (
          <div className="flex flex-col items-end gap-0.5">
            <span className="inline-flex items-center gap-1 text-amber-400 text-[10px] font-bold">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>Importo inferiore</span>
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              Trovati {formatCurrency(p.reconciledBrokerAmount || 0, cur)}
              {p.reconciledSymbol ? ` · ${p.reconciledSymbol}` : ''}
            </span>
          </div>
        );
      case 'WAITING_PAYOUT':
        return (
          <span
            className="inline-flex items-center gap-1 text-slate-400 text-[10px]"
            title={`Finestra di accredito: ${formatDateString(p.payoutWindowStart, lang)} – ${formatDateString(p.payoutWindowEnd, lang)}`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span>In attesa</span>
          </span>
        );
      case 'NOT_FOUND':
        return (
          <span
            className="inline-flex items-center gap-1 text-amber-400 text-[10px]"
            title={`Nessun acquisto trovato tra ${formatDateString(p.payoutWindowStart, lang)} e ${formatDateString(p.payoutWindowEnd, lang)}`}
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span>Nessun acquisto</span>
          </span>
        );
      default:
        return <span className="text-slate-500">—</span>;
    }
  };

  return (
    <div className="bg-slate-900/40 border border-slate-800/80 rounded-3xl p-4 sm:p-5 space-y-3 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="p-2 bg-violet-500/10 rounded-xl text-violet-400 border border-violet-500/20">
            <Gift className="w-4 h-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="font-extrabold text-xs sm:text-sm text-white uppercase font-mono tracking-wide">
                Monitor Saveback / Cashback
              </h4>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                Opzionale • {programs.length}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Stime vs accrediti confermati, massimali di periodo e verifica in sola lettura sull'ETF collegato.
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 ml-1" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 ml-1" />
          )}
        </button>

        <button
          type="button"
          disabled={entities.length === 0}
          onClick={openCreateForm}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/30 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nuovo programma</span>
        </button>
      </div>

      {expanded && (
        <div className="space-y-4 pt-2 border-t border-slate-800/70">
          {reports.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">
              Nessun programma Cashback / Saveback configurato per il perimetro selezionato.
            </p>
          ) : (
            reports.map(rep => {
              const ent = entities.find(e => e.id === rep.program.entityId);
              const cur = ent?.currency || 'EUR';
              const cp = rep.currentPeriod;
              const isEnded = Boolean(rep.program.activeTo && rep.program.activeTo < todayStr);
              const linkedPortfolio = rep.program.reconciledPortfolioId
                ? portfolios.find(pf => pf.id === rep.program.reconciledPortfolioId)
                : undefined;

              return (
                <div
                  key={rep.program.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="font-bold text-white flex flex-wrap items-center gap-2">
                        <span>{rep.program.name}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                          {rep.program.ratePct}% • max {formatCurrency(rep.program.capPerPeriod, cur)} / {getPeriodicityLabel(rep.program.periodicity)}
                        </span>
                        {!rep.program.isActive ? (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 font-semibold">
                            Sospeso
                          </span>
                        ) : isEnded ? (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                            Concluso
                          </span>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                            Attivo
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{ent?.name || rep.program.entityId}</span>
                        <span>•</span>
                        <span>
                          Dal {formatDateString(rep.program.activeFrom, lang)}
                          {rep.program.activeTo ? ` al ${formatDateString(rep.program.activeTo, lang)}` : ''}
                        </span>
                        <span>•</span>
                        <span>
                          Accredito:{' '}
                          {rep.program.payoutTiming === 'NEXT_PERIOD'
                            ? `periodo successivo${rep.program.payoutDayStart ? ` (dal giorno ${rep.program.payoutDayStart})` : ''}`
                            : 'stesso periodo'}
                        </span>
                        {linkedPortfolio && (
                          <>
                            <span>•</span>
                            <span className="text-sky-300">
                              Verifica: {linkedPortfolio.name}
                              {rep.program.reconciledSymbol ? ` → ${rep.program.reconciledSymbol}` : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditForm(rep.program)}
                        className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Modifica programma"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteProgram(rep.program.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 cursor-pointer"
                        title="Elimina programma"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {cp && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-slate-400 font-sans block">Spesa idonea ({cp.label})</span>
                        <span className="text-sm font-bold text-white">{formatCurrency(cp.eligibleSpend, cur)}</span>
                      </div>
                      <div
                        className="p-2.5 bg-slate-900 rounded-xl border border-slate-800"
                        title="Valore teorico calcolato moltiplicando le spese idonee del periodo per l'aliquota configurata (entro il massimale)."
                      >
                        <span className="text-[10px] text-amber-400 font-sans block">Stimato (calcolato)</span>
                        <span className="text-sm font-bold text-amber-300">{formatCurrency(cp.estimatedBenefit, cur)}</span>
                      </div>
                      <div
                        className="p-2.5 bg-slate-900 rounded-xl border border-slate-800"
                        title="Somma reale dei movimenti di accredito riconosciuti dalla tipologia e dalle parole chiave impostate."
                      >
                        <span className="text-[10px] text-emerald-400 font-sans block">Confermato (accrediti)</span>
                        <span className="text-sm font-bold text-emerald-400">
                          {cp.isAwaitingPayout && cp.confirmedBenefit === 0
                            ? 'In attesa'
                            : formatCurrency(cp.confirmedBenefit, cur)}
                        </span>
                      </div>
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-slate-400 font-sans block">Residuo ottenibile</span>
                        <span className="text-sm font-bold text-sky-400">{formatCurrency(cp.remainingCap, cur)}</span>
                      </div>
                    </div>
                  )}

                  {/* Compact cognitive legend */}
                  <div className="px-3 py-2 rounded-xl bg-slate-900/70 border border-slate-800/80 text-[10px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      <strong className="text-slate-300">Stimato:</strong> spesa idonea × {rep.program.ratePct}% (atteso)
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                      <strong className="text-slate-300">Confermato:</strong> accredito reale dalla causale indicata
                    </span>
                    {linkedPortfolio && (
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-sky-400" />
                        <strong className="text-slate-300">Verifica ETF:</strong> riscontro in sola lettura su {rep.program.reconciledSymbol || linkedPortfolio.name}
                      </span>
                    )}
                  </div>

                  {rep.periods.length > 0 && (
                    <div className="overflow-x-auto border border-slate-800/80 rounded-xl">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-900 text-[10px] font-mono text-slate-400 uppercase">
                          <tr className="border-b border-slate-800">
                            <th className="py-1.5 px-2.5">Periodo maturazione</th>
                            <th className="py-1.5 px-2.5 text-right">Spesa idonea</th>
                            <th className="py-1.5 px-2.5 text-right">Rimborsi</th>
                            <th className="py-1.5 px-2.5 text-right" title="Calcolato dalle spese idonee × aliquota %">
                              Stimato
                            </th>
                            <th className="py-1.5 px-2.5 text-right" title="Somma dei movimenti di accredito riconosciuti">
                              Confermato
                            </th>
                            <th className="py-1.5 px-2.5 text-right" title="Verifica in sola lettura degli acquisti ETF nella finestra di accredito">
                              Verifica ETF
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/40 font-mono">
                          {rep.periods.slice(0, 12).map(p => (
                            <tr key={p.periodKey} className="hover:bg-slate-800/20">
                              <td className="py-1.5 px-2.5 text-slate-200 whitespace-nowrap">
                                <span className="font-bold">{p.label}</span>
                                {rep.program.payoutTiming === 'NEXT_PERIOD' && (
                                  <span className="block text-[9px] text-slate-500 font-sans">
                                    finestra: {formatDateString(p.payoutWindowStart, lang)} – {formatDateString(p.payoutWindowEnd, lang)}
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2.5 text-right text-slate-200 whitespace-nowrap">
                                {formatCurrency(p.eligibleSpend, cur)}
                              </td>
                              <td className="py-1.5 px-2.5 text-right text-rose-400 whitespace-nowrap">
                                {p.refundsSubtracted > 0 ? `-${formatCurrency(p.refundsSubtracted, cur)}` : '—'}
                              </td>
                              <td className="py-1.5 px-2.5 text-right text-amber-300 whitespace-nowrap">
                                {formatCurrency(p.estimatedBenefit, cur)}
                              </td>
                              <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                {p.confirmedBenefit > 0 ? (
                                  <div>
                                    <span className="text-emerald-400 font-bold">
                                      {formatCurrency(p.confirmedBenefit, cur)}
                                    </span>
                                    {p.confirmedDates.length > 0 && (
                                      <span className="block text-[9px] text-slate-500 font-sans">
                                        accr. {formatDateString(p.confirmedDates[p.confirmedDates.length - 1], lang)}
                                      </span>
                                    )}
                                  </div>
                                ) : p.isAwaitingPayout ? (
                                  <span className="text-slate-400 font-sans text-[10px]">In attesa</span>
                                ) : (
                                  <span className="text-slate-500">{formatCurrency(0, cur)}</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-sans whitespace-nowrap">
                                {renderReconciliationCell(p, cur)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {formOpen && (
        <ModalPortal isOpen>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
            dir={lang === 'ar' ? 'rtl' : 'ltr'}
            onClick={e => e.target === e.currentTarget && setFormOpen(false)}
          >
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-2xl w-full max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="font-extrabold text-base text-white flex items-center gap-2">
                  <Gift className="w-5 h-5 text-violet-400" />
                  <span>
                    {editingProgramId
                      ? 'Modifica programma Saveback / Cashback'
                      : 'Configura programma Saveback / Cashback'}
                  </span>
                </h3>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveProgram} className="space-y-4 text-xs">
                {/* BLOCK 1: Identity & validity */}
                <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300 font-mono">
                    1. Identità e validità
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Nome programma *</label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="es. Saveback carta 1%"
                        className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Entità (conto liquidità) *</label>
                      <select
                        value={entityId}
                        onChange={e => {
                          setEntityId(e.target.value);
                          setDestinationPotId('');
                        }}
                        className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                      >
                        {entities.map(ent => (
                          <option key={ent.id} value={ent.id}>
                            {ent.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Attivo dal *</label>
                      <input
                        type="date"
                        required
                        value={activeFrom}
                        onChange={e => setActiveFrom(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Attivo fino al (opz.)</label>
                      <input
                        type="date"
                        value={activeTo}
                        min={activeFrom || undefined}
                        onChange={e => setActiveTo(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={e => setIsActive(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span className="font-semibold text-slate-200">
                        {isActive ? 'Programma attivo' : 'Sospeso'}
                      </span>
                    </label>
                  </div>
                </div>

                {/* BLOCK 2: Earning rules (Estimated) */}
                <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300 font-mono">
                      2. Come si matura (colonna Stimato)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Aliquota (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={ratePct}
                        onChange={e => setRatePct(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Massimale</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={capPerPeriod}
                        onChange={e => setCapPerPeriod(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Periodicità</label>
                      <select
                        value={periodicity}
                        onChange={e => setPeriodicity(e.target.value as any)}
                        className="w-full bg-slate-950 border border-slate-800 px-2 py-2 rounded-xl text-white"
                      >
                        <option value="MONTHLY">Mensile</option>
                        <option value="QUARTERLY">Trimestrale</option>
                        <option value="YEARLY">Annuale</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Arrotond.</label>
                      <select
                        value={roundingRule}
                        onChange={e => setRoundingRule(e.target.value as SavebackRoundingRule)}
                        className="w-full bg-slate-950 border border-slate-800 px-2 py-2 rounded-xl text-white"
                      >
                        <option value="FLOOR_CENT">Difetto 0,01 (tronc.)</option>
                        <option value="ROUND_CENT">Arrot. 0,01</option>
                        <option value="CEIL_CENT">Eccesso 0,01</option>
                        <option value="FLOOR_EURO">Difetto 1 €</option>
                        <option value="NONE">Nessuno (tronca a 0,01)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">
                      Applicazione arrotondamento / troncamento
                    </label>
                    <select
                      value={roundingScope}
                      onChange={e => setRoundingScope(e.target.value as 'PER_PERIOD' | 'PER_TX')}
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    >
                      <option value="PER_PERIOD">
                        Sul totale del periodo (es. somma esatta × % poi tronca/arrotonda)
                      </option>
                      <option value="PER_TX">
                        Su ogni singola transazione (es. tronca/arrotonda ogni spesa)
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Tipologie spesa idonee</label>
                    <div className="flex flex-wrap gap-1.5">
                      {outflowTypes.map(ot => {
                        const active = eligibleTypes.includes(ot.id);
                        return (
                          <button
                            key={ot.id}
                            type="button"
                            onClick={() =>
                              setEligibleTypes(prev =>
                                active ? prev.filter(id => id !== ot.id) : [...prev, ot.id]
                              )
                            }
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                              active
                                ? 'bg-violet-600/30 border-violet-500 text-violet-200'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            {ot.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">
                      Parole chiave spese escluse nelle note (opz., separate da virgola)
                    </label>
                    <input
                      type="text"
                      value={excludedKeywords}
                      onChange={e => setExcludedKeywords(e.target.value)}
                      placeholder="es. transfer, crypto, atm"
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    />
                  </div>
                </div>

                {/* BLOCK 3: Payout timing & matching (Confirmed) */}
                <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 font-mono">
                      3. Come si accredita (colonna Confermato)
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-300 font-mono">
                      {previewMatchedRewardsCount} {previewMatchedRewardsCount === 1 ? 'movimento riconosciuto' : 'movimenti riconosciuti'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-slate-400 font-semibold">Tempistica di accredito / investimento</label>
                      <select
                        value={payoutTiming}
                        onChange={e => setPayoutTiming(e.target.value as 'SAME_PERIOD' | 'NEXT_PERIOD')}
                        className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                      >
                        <option value="NEXT_PERIOD">
                          Periodo successivo (es. spese di aprile → accredito a inizio maggio)
                        </option>
                        <option value="SAME_PERIOD">
                          Stesso periodo (spese e accredito nello stesso mese/periodo)
                        </option>
                      </select>
                    </div>
                    {payoutTiming === 'NEXT_PERIOD' && (
                      <div className="space-y-1">
                        <label className="text-slate-400 font-semibold">Dal giorno (es. 2)</label>
                        <input
                          type="number"
                          min="1"
                          max="28"
                          value={payoutDayStart}
                          onChange={e => setPayoutDayStart(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">
                      Tipologie movimento dell'accredito Saveback / Cashback
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {inflowTypes.map(it => {
                        const active = rewardTypes.includes(it.id);
                        return (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() =>
                              setRewardTypes(prev =>
                                active ? prev.filter(id => id !== it.id) : [...prev, it.id]
                              )
                            }
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                              active
                                ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            {it.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">
                      Causale / parole chiave nelle note dell'accredito (opz., separate da virgola)
                    </label>
                    <input
                      type="text"
                      value={rewardKeywords}
                      onChange={e => setRewardKeywords(e.target.value)}
                      placeholder="es. saveback, cashback, reward"
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    />
                    <p className="text-[10px] text-slate-500 flex items-center gap-1">
                      <Info className="w-3 h-3 shrink-0" />
                      <span>
                        Se compilato, verranno contati solo gli accrediti delle tipologie selezionate la cui causale contiene almeno una di queste parole.
                      </span>
                    </p>
                  </div>
                </div>

                {/* BLOCK 4: Destination & read-only ETF reconciliation */}
                <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 space-y-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300 font-mono block">
                    4. Destinazione e verifica ETF (opzionale)
                  </span>

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Destinazione del beneficio</label>
                    <select
                      value={destination}
                      onChange={e => setDestination(e.target.value as any)}
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    >
                      <option value="REINVESTED_PORTFOLIO">Reinvestito in portafoglio (non spendibile)</option>
                      <option value="FREE_CASH">Liquidità libera</option>
                      <option value="POT">Salvadanaio dedicato</option>
                    </select>
                  </div>

                  {destination === 'REINVESTED_PORTFOLIO' && portfolios.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-slate-400 font-semibold">Portafoglio broker (opz.)</label>
                          <select
                            value={reconciledPortfolioId}
                            onChange={e => {
                              setReconciledPortfolioId(e.target.value);
                              setReconciledSymbol('');
                            }}
                            className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                          >
                            <option value="">Nessuna verifica automatica</option>
                            {portfolios.map(p => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {reconciledPortfolioId && (
                          <div className="space-y-1">
                            <label className="text-slate-400 font-semibold">ETF / Ticker destinatario (opz.)</label>
                            <select
                              value={reconciledSymbol}
                              onChange={e => setReconciledSymbol(e.target.value)}
                              className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                            >
                              <option value="">Tutti gli strumenti del portafoglio</option>
                              {portfolioTickers.map(sym => (
                                <option key={sym} value={sym}>
                                  {sym}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <p className="text-[10px] text-sky-200/80 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-950/30 border border-sky-500/25">
                        <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span>
                          Collegamento in sola lettura esclusivo di questo monitor: controlla se esiste l'acquisto corrispondente nella finestra di accredito senza modificare mai portafoglio, transazioni né dashboard titoli.
                        </span>
                      </p>
                    </div>
                  )}

                  {destination === 'POT' && (
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Salvadanaio destinazione</label>
                      <select
                        value={destinationPotId}
                        onChange={e => setDestinationPotId(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                      >
                        <option value="">Seleziona salvadanaio...</option>
                        {cashPots
                          .filter(p => p.entityId === entityId && !p.isArchived)
                          .map(p => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Condizioni di eleggibilità (nota promemoria)</label>
                    <input
                      type="text"
                      value={eligibilityNote}
                      onChange={e => setEligibilityNote(e.target.value)}
                      placeholder="es. PAC mensile attivo di almeno 50 €"
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold cursor-pointer"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer"
                  >
                    {editingProgramId ? 'Salva modifiche' : 'Salva programma'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
