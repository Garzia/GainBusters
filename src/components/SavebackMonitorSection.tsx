/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modulo UI complementare e separato: Monitor Saveback / Cashback configurabile.
 * Non contiene alcuna regola specifica di broker hardcoded.
 * Distingue stime vs accrediti confermati e verifica la riconciliazione col portafoglio.
 */

import React, { useMemo, useState } from 'react';
import {
  Gift,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  X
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
  SavebackRoundingRule
} from '../types.ts';
import { evaluateSavebackProgram } from '../utils/savebackMonitor.ts';
import { generateCashId } from '../utils/cashAllocation.ts';
import { formatCurrency } from '../App.tsx';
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

  const programs = useMemo(() => {
    const all = db.savebackPrograms || [];
    if (selectedEntityId === 'ALL') return all;
    return all.filter(p => p.entityId === selectedEntityId);
  }, [db.savebackPrograms, selectedEntityId]);

  const portfolios: Portfolio[] = db.portfolios || [];
  const brokerTxs = db.transactions || [];
  const cashPots: CashPot[] = db.cashPots || [];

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
  const [ratePct, setRatePct] = useState('1');
  const [capPerPeriod, setCapPerPeriod] = useState('15');
  const [periodicity, setPeriodicity] = useState<'MONTHLY' | 'QUARTERLY' | 'YEARLY'>('MONTHLY');
  const [roundingRule, setRoundingRule] = useState<SavebackRoundingRule>('FLOOR_CENT');
  const [eligibleTypes, setEligibleTypes] = useState<string[]>([NonTickerMovementType.CARD_SPEND]);
  const [destination, setDestination] = useState<'REINVESTED_PORTFOLIO' | 'FREE_CASH' | 'POT'>('REINVESTED_PORTFOLIO');
  const [reconciledPortfolioId, setReconciledPortfolioId] = useState('');
  const [destinationPotId, setDestinationPotId] = useState('');
  const [excludedKeywords, setExcludedKeywords] = useState('');
  const [eligibilityNote, setEligibilityNote] = useState('');
  const [activeFrom, setActiveFrom] = useState(new Date().toISOString().substring(0, 7) + '-01');

  const handleSaveProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEnt = entityId || defaultEntity;
    if (!targetEnt || !name.trim()) return;

    const newProgram: SavebackProgramConfig = {
      id: generateCashId('sb'),
      entityId: targetEnt,
      name: name.trim(),
      ratePct: Math.max(0, parseFloat(ratePct.replace(',', '.')) || 0),
      capPerPeriod: Math.max(0, parseFloat(capPerPeriod.replace(',', '.')) || 0),
      periodicity,
      eligibleMovementTypes: eligibleTypes.length > 0 ? eligibleTypes : [NonTickerMovementType.CARD_SPEND],
      rewardMovementTypes: [NonTickerMovementType.CASHBACK],
      roundingRule,
      eligibilityConditionNote: eligibilityNote.trim() || undefined,
      excludedNoteKeywords: excludedKeywords
        .split(',')
        .map(k => k.trim())
        .filter(Boolean),
      destination,
      reconciledPortfolioId: destination === 'REINVESTED_PORTFOLIO' ? reconciledPortfolioId || undefined : undefined,
      destinationPotId: destination === 'POT' ? destinationPotId || undefined : undefined,
      activeFrom,
      isActive: true,
      createdAt: new Date().toISOString()
    };

    await onSaveDb({
      ...db,
      savebackPrograms: [...(db.savebackPrograms || []), newProgram]
    });
    setFormOpen(false);
    setName('');
    setExpanded(true);
  };

  const handleDeleteProgram = async (id: string) => {
    await onSaveDb({
      ...db,
      savebackPrograms: (db.savebackPrograms || []).filter(p => p.id !== id)
    });
  };

  const outflowTypes = movementTypeConfigs.filter(c => c.direction === 'OUTFLOW');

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
              Stime vs accrediti confermati, massimali di periodo e riconciliazione con il portafoglio titoli.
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
          onClick={() => {
            setEntityId(defaultEntity);
            setFormOpen(true);
          }}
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
              return (
                <div
                  key={rep.program.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{rep.program.name}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                          {rep.program.ratePct}% • max {formatCurrency(rep.program.capPerPeriod, cur)} / {rep.program.periodicity}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {ent?.name || rep.program.entityId} • Destinazione:{' '}
                        {rep.program.destination === 'REINVESTED_PORTFOLIO'
                          ? 'Reinvestito in portafoglio (non spendibile)'
                          : rep.program.destination === 'POT'
                          ? 'Salvadanaio dedicato'
                          : 'Liquidità libera'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteProgram(rep.program.id)}
                      className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 cursor-pointer"
                      title="Elimina programma"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {cp && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-slate-400 font-sans block">Spesa idonea ({cp.label})</span>
                        <span className="text-sm font-bold text-white">{formatCurrency(cp.eligibleSpend, cur)}</span>
                      </div>
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-amber-400 font-sans block">Beneficio stimato</span>
                        <span className="text-sm font-bold text-amber-300">{formatCurrency(cp.estimatedBenefit, cur)}</span>
                      </div>
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-emerald-400 font-sans block">Confermato (accrediti)</span>
                        <span className="text-sm font-bold text-emerald-400">{formatCurrency(cp.confirmedBenefit, cur)}</span>
                      </div>
                      <div className="p-2.5 bg-slate-900 rounded-xl border border-slate-800">
                        <span className="text-[10px] text-slate-400 font-sans block">Residuo ottenibile</span>
                        <span className="text-sm font-bold text-sky-400">{formatCurrency(cp.remainingCap, cur)}</span>
                      </div>
                    </div>
                  )}

                  {rep.periods.length > 0 && (
                    <div className="overflow-x-auto border border-slate-800/80 rounded-xl">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-slate-900 text-[10px] font-mono text-slate-400 uppercase">
                          <tr className="border-b border-slate-800">
                            <th className="py-1.5 px-2.5">Periodo</th>
                            <th className="py-1.5 px-2.5 text-right">Spesa idonea</th>
                            <th className="py-1.5 px-2.5 text-right">Rimborsi</th>
                            <th className="py-1.5 px-2.5 text-right">Stimato</th>
                            <th className="py-1.5 px-2.5 text-right">Confermato</th>
                            <th className="py-1.5 px-2.5 text-right">Riconciliazione</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/40 font-mono">
                          {rep.periods.slice(0, 12).map(p => (
                            <tr key={p.periodKey} className="hover:bg-slate-800/20">
                              <td className="py-1.5 px-2.5 text-slate-300">{p.label}</td>
                              <td className="py-1.5 px-2.5 text-right text-slate-200">{formatCurrency(p.eligibleSpend, cur)}</td>
                              <td className="py-1.5 px-2.5 text-right text-rose-400">
                                {p.refundsSubtracted > 0 ? `-${formatCurrency(p.refundsSubtracted, cur)}` : '—'}
                              </td>
                              <td className="py-1.5 px-2.5 text-right text-amber-300">{formatCurrency(p.estimatedBenefit, cur)}</td>
                              <td className="py-1.5 px-2.5 text-right text-emerald-400">{formatCurrency(p.confirmedBenefit, cur)}</td>
                              <td className="py-1.5 px-2.5 text-right font-sans">
                                {p.isReconciledWithBroker === true ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px]">
                                    <CheckCircle2 className="w-3 h-3" /> Riconciliato
                                  </span>
                                ) : p.isReconciledWithBroker === false ? (
                                  <span className="inline-flex items-center gap-1 text-amber-400 text-[10px]">
                                    <AlertTriangle className="w-3 h-3" /> Verifica broker
                                  </span>
                                ) : (
                                  <span className="text-slate-500">—</span>
                                )}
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
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-lg w-full max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="font-extrabold text-base text-white flex items-center gap-2">
                  <Gift className="w-5 h-5 text-violet-400" />
                  <span>Configura programma Saveback / Cashback</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveProgram} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Nome programma *</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="es. Cashback carta 1%"
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Entità *</label>
                    <select
                      value={entityId}
                      onChange={e => setEntityId(e.target.value)}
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

                <div className="grid grid-cols-3 gap-2">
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
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Arrotondamento per tx</label>
                    <select
                      value={roundingRule}
                      onChange={e => setRoundingRule(e.target.value as SavebackRoundingRule)}
                      className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white"
                    >
                      <option value="FLOOR_CENT">Per difetto al centesimo</option>
                      <option value="ROUND_CENT">Arrotonda al centesimo</option>
                      <option value="CEIL_CENT">Per eccesso al centesimo</option>
                      <option value="FLOOR_EURO">Per difetto all'euro</option>
                      <option value="NONE">Nessuno</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Attivo dal</label>
                    <input
                      type="date"
                      value={activeFrom}
                      onChange={e => setActiveFrom(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl text-white font-mono"
                    />
                  </div>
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
                  <div className="space-y-1">
                    <label className="text-slate-400 font-semibold">Portafoglio broker per riconciliazione (opz.)</label>
                    <select
                      value={reconciledPortfolioId}
                      onChange={e => setReconciledPortfolioId(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    >
                      <option value="">Nessuno</option>
                      {portfolios.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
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
                  <label className="text-slate-400 font-semibold">Parole chiave escluse nelle note (separate da virgola)</label>
                  <input
                    type="text"
                    value={excludedKeywords}
                    onChange={e => setExcludedKeywords(e.target.value)}
                    placeholder="es. transfer, crypto, atm"
                    className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-400 font-semibold">Condizioni di eleggibilità (nota)</label>
                  <input
                    type="text"
                    value={eligibilityNote}
                    onChange={e => setEligibilityNote(e.target.value)}
                    placeholder="es. PAC mensile attivo di almeno 50 €"
                    className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer"
                  >
                    Salva programma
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
