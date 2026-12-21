/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sezione UI principale per i Salvadanai virtuali (Virtual Cash Allocation)
 * dentro "Attività e Investimenti Senza Ticker".
 *
 * Mostra:
 * - KPI dedicati (Saldo effettivo, Liquidità protetta, Liquidità libera, Deficit, Copertura %)
 * - Barra di distribuzione orizzontale
 * - Avvisi di riconciliazione, deficit, movimenti ambigui e mancata compensazione tra entità
 * - Card dei singoli salvadanai (FIXED_RESERVE, PROJECT_POT, YIELD_ACCUMULATOR)
 * - Grafico SVG interattivo di Analisi storica salvadanai con periodi di deficit
 */

import React, { useMemo, useState } from 'react';
import {
  PiggyBank,
  ShieldCheck,
  TrendingUp,
  ArrowLeftRight,
  History,
  Settings2,
  Plus,
  AlertTriangle,
  CheckCircle2,
  Edit,
  Sparkles,
  Info,
  FolderKanban,
  ChevronDown,
  ChevronUp,
  Calendar,
  ExternalLink,
  AlertCircle,
  Layers,
  GripVertical
} from 'lucide-react';
import {
  CashAllocationEvent,
  CashPot,
  LanguagePhrases,
  NonTickerEntity,
  NonTickerMovement,
  NonTickerMovementTypeConfig,
  NonTickerProject,
  SavebackProgramConfig
} from '../types.ts';
import {
  AggregateCashAllocationSummary,
  CashCoverageStatus,
  EntityCashAllocationSummary,
  buildCashAllocationTimeline,
  isEntityCashAllocationCompatible,
  sortCashPots
} from '../utils/cashAllocation.ts';
import { formatCurrency } from '../App.tsx';
import { formatDateString } from '../utils.ts';
import {
  CashModalMode,
  getPotTypeIcon,
  getPotTypeLabel
} from './CashAllocationModals.tsx';

interface CashAllocationSectionProps {
  selectedEntityId: string;
  entities: NonTickerEntity[];
  movements: NonTickerMovement[];
  projects: NonTickerProject[];
  cashPots: CashPot[];
  cashAllocationEvents: CashAllocationEvent[];
  movementTypeConfigs: NonTickerMovementTypeConfig[];
  savebackPrograms: SavebackProgramConfig[];
  singleSummary: EntityCashAllocationSummary | null;
  aggregateSummary: AggregateCashAllocationSummary;
  onOpenModal: (mode: CashModalMode) => void;
  onSelectEntity: (entityId: string) => void;
  onEditMovement: (movement: NonTickerMovement) => void;
  onReorderPots?: (entityId: string, orderedPotIds: string[]) => Promise<void>;
  selectedCurrency: string;
  t: LanguagePhrases;
  lang: string;
}

const getStatusBadge = (status: CashCoverageStatus) => {
  switch (status) {
    case 'COVERED':
      return {
        label: 'Riserve coperte',
        className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        icon: <CheckCircle2 className="w-3.5 h-3.5" />
      };
    case 'LOW_FREE_CASH':
      return {
        label: 'Liquidità libera ridotta',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        icon: <AlertTriangle className="w-3.5 h-3.5" />
      };
    case 'DEFICIT':
      return {
        label: 'Deficit di copertura',
        className: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
        icon: <AlertCircle className="w-3.5 h-3.5" />
      };
    case 'NO_RESERVES':
      return {
        label: 'Nessuna riserva',
        className: 'bg-slate-800 text-slate-300 border-slate-700',
        icon: <Info className="w-3.5 h-3.5" />
      };
    case 'UNRECONCILED':
      return {
        label: 'Da riconciliare',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        icon: <AlertTriangle className="w-3.5 h-3.5" />
      };
    default:
      return {
        label: 'Disabilitato',
        className: 'bg-slate-800 text-slate-400 border-slate-700',
        icon: <Info className="w-3.5 h-3.5" />
      };
  }
};

interface CashAllocationHistoryChartProps {
  entity: NonTickerEntity;
  movements: NonTickerMovement[];
  cashPots: CashPot[];
  cashAllocationEvents: CashAllocationEvent[];
  movementTypeConfigs: NonTickerMovementTypeConfig[];
  savebackPrograms: SavebackProgramConfig[];
  currency: string;
  lang: string;
}

const CashAllocationHistoryChart: React.FC<CashAllocationHistoryChartProps> = ({
  entity,
  movements,
  cashPots,
  cashAllocationEvents,
  movementTypeConfigs,
  savebackPrograms,
  currency,
  lang
}) => {
  const [showActual, setShowActual] = useState(true);
  const [showProtected, setShowProtected] = useState(true);
  const [showFree, setShowFree] = useState(true);
  const [visiblePotIds, setVisiblePotIds] = useState<string[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const entityPots = useMemo(
    () => sortCashPots(cashPots.filter(p => p.entityId === entity.id && !p.isArchived)),
    [cashPots, entity.id]
  );

  const timeline = useMemo(
    () =>
      buildCashAllocationTimeline(
        entity,
        movements,
        cashPots,
        cashAllocationEvents,
        movementTypeConfigs,
        undefined,
        undefined,
        savebackPrograms
      ),
    [entity, movements, cashPots, cashAllocationEvents, movementTypeConfigs, savebackPrograms]
  );

  const points = timeline.points;
  const deficitPeriods = timeline.deficitPeriods;

  const togglePotLine = (potId: string) => {
    setVisiblePotIds(prev =>
      prev.includes(potId) ? prev.filter(id => id !== potId) : [...prev, potId]
    );
  };

  if (points.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-slate-400 bg-slate-950/30 border border-slate-800/60 rounded-2xl">
        Nessun dato storico disponibile a partire dalla data di decorrenza configurata.
      </div>
    );
  }

  const width = 800;
  const height = 260;
  const padL = 62;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const values: number[] = [0];
  points.forEach(pt => {
    if (showActual) values.push(pt.actualCashBalance);
    if (showProtected) values.push(pt.protectedCash);
    if (showFree) values.push(pt.freeCashRaw);
    visiblePotIds.forEach(id => values.push(pt.potBalances[id] || 0));
  });

  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = Math.max(10, rawMax - rawMin);
  const minVal = rawMin < 0 ? rawMin - span * 0.1 : 0;
  const maxVal = rawMax + span * 0.1;
  const range = Math.max(1, maxVal - minVal);

  const getX = (i: number) =>
    points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
  const getY = (v: number) => padT + plotH - ((v - minVal) / range) * plotH;

  const buildPath = (getter: (pt: typeof points[number]) => number) =>
    points
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${getX(idx).toFixed(1)} ${getY(getter(pt)).toFixed(1)}`)
      .join(' ');

  const zeroY = getY(0);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(f => minVal + f * range);
  const hovered = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;

  return (
    <div className="space-y-3">
      {/* Series toggles */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => setShowActual(v => !v)}
          className={`px-2.5 py-1 rounded-lg border font-bold transition cursor-pointer flex items-center gap-1.5 ${
            showActual
              ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
              : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-sky-400" />
          <span>Saldo effettivo</span>
        </button>

        <button
          type="button"
          onClick={() => setShowProtected(v => !v)}
          className={`px-2.5 py-1 rounded-lg border font-bold transition cursor-pointer flex items-center gap-1.5 ${
            showProtected
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>Liquidità protetta</span>
        </button>

        <button
          type="button"
          onClick={() => setShowFree(v => !v)}
          className={`px-2.5 py-1 rounded-lg border font-bold transition cursor-pointer flex items-center gap-1.5 ${
            showFree
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-amber-400" />
          <span>Liquidità libera (netta)</span>
        </button>

        {entityPots.map(pot => {
          const active = visiblePotIds.includes(pot.id);
          return (
            <button
              key={pot.id}
              type="button"
              onClick={() => togglePotLine(pot.id)}
              className={`px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                active
                  ? 'bg-slate-800 text-white border-slate-600'
                  : 'bg-slate-950/40 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: pot.color || '#6366f1' }}
              />
              <span className="truncate max-w-[120px]">{pot.name}</span>
            </button>
          );
        })}
      </div>

      {/* SVG chart */}
      <div className="relative bg-slate-950/60 border border-slate-800/80 rounded-2xl p-2 sm:p-3 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Deficit background shading */}
          {points.map((pt, idx) => {
            if (!pt.isDeficit) return null;
            const xCurr = getX(idx);
            const xPrev = idx > 0 ? (getX(idx - 1) + xCurr) / 2 : padL;
            const xNext = idx < points.length - 1 ? (xCurr + getX(idx + 1)) / 2 : width - padR;
            return (
              <rect
                key={`def-${pt.date}`}
                x={xPrev}
                y={padT}
                width={Math.max(4, xNext - xPrev)}
                height={plotH}
                fill="#f43f5e"
                opacity="0.10"
              />
            );
          })}

          {/* Horizontal grid & Y labels */}
          {yTicks.map((val, i) => {
            const y = getY(val);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#334155"
                  strokeOpacity="0.45"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="#94a3b8"
                  className="font-mono"
                >
                  {Math.round(val).toLocaleString()}
                </text>
              </g>
            );
          })}

          {/* Zero baseline */}
          {minVal < 0 && (
            <line
              x1={padL}
              y1={zeroY}
              x2={width - padR}
              y2={zeroY}
              stroke="#f43f5e"
              strokeOpacity="0.65"
              strokeWidth="1.2"
            />
          )}

          {/* Lines */}
          {showProtected && (
            <path
              d={buildPath(p => p.protectedCash)}
              fill="none"
              stroke="#10b981"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {showActual && (
            <path
              d={buildPath(p => p.actualCashBalance)}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {showFree && (
            <path
              d={buildPath(p => p.freeCashRaw)}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="1.8"
              strokeDasharray="5 3"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {visiblePotIds.map(potId => {
            const pot = entityPots.find(p => p.id === potId);
            if (!pot) return null;
            return (
              <path
                key={potId}
                d={buildPath(p => p.potBalances[potId] || 0)}
                fill="none"
                stroke={pot.color || '#6366f1'}
                strokeWidth="1.6"
                strokeOpacity="0.9"
                strokeDasharray="2 2"
              />
            );
          })}

          {/* X-axis date ticks */}
          {points.map((pt, idx) => {
            const step = Math.max(1, Math.ceil(points.length / 6));
            const isEdge = idx === 0 || idx === points.length - 1;
            if (!isEdge && idx % step !== 0) return null;
            return (
              <text
                key={`x-${pt.date}-${idx}`}
                x={getX(idx)}
                y={height - 10}
                textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                fontSize="10"
                fill="#94a3b8"
                className="font-mono"
              >
                {formatDateString(pt.date, lang)}
              </text>
            );
          })}

          {/* Hover vertical marker & dots */}
          {hoverIdx !== null && hovered && (
            <g>
              <line
                x1={getX(hoverIdx)}
                y1={padT}
                x2={getX(hoverIdx)}
                y2={padT + plotH}
                stroke="#cbd5e1"
                strokeOpacity="0.5"
                strokeDasharray="3 3"
              />
              {showActual && (
                <circle
                  cx={getX(hoverIdx)}
                  cy={getY(hovered.actualCashBalance)}
                  r="4"
                  fill="#38bdf8"
                  stroke="#0f172a"
                  strokeWidth="1.5"
                />
              )}
              {showProtected && (
                <circle
                  cx={getX(hoverIdx)}
                  cy={getY(hovered.protectedCash)}
                  r="4"
                  fill="#10b981"
                  stroke="#0f172a"
                  strokeWidth="1.5"
                />
              )}
              {showFree && (
                <circle
                  cx={getX(hoverIdx)}
                  cy={getY(hovered.freeCashRaw)}
                  r="3.5"
                  fill={hovered.isDeficit ? '#f43f5e' : '#f59e0b'}
                  stroke="#0f172a"
                  strokeWidth="1.5"
                />
              )}
              {entityPots
                .filter(pot => visiblePotIds.includes(pot.id))
                .map(pot => (
                  <circle
                    key={`dot-${pot.id}`}
                    cx={getX(hoverIdx)}
                    cy={getY(hovered.potBalances[pot.id] || 0)}
                    r="3.5"
                    fill={pot.color || '#6366f1'}
                    stroke="#0f172a"
                    strokeWidth="1.5"
                  />
                ))}
            </g>
          )}

          {/* Transparent hit targets */}
          {points.map((pt, idx) => {
            const xCurr = getX(idx);
            const xPrev = idx > 0 ? (getX(idx - 1) + xCurr) / 2 : padL;
            const xNext = idx < points.length - 1 ? (xCurr + getX(idx + 1)) / 2 : width - padR;
            return (
              <rect
                key={`hit-${pt.date}-${idx}`}
                x={xPrev}
                y={padT}
                width={Math.max(8, xNext - xPrev)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
                onClick={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>

        {/* Tooltip */}
        {hovered && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-[11px] font-mono">
            <span className="font-bold text-white">{formatDateString(hovered.date, lang)}</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {showActual && (
                <span className="text-sky-300 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
                  <span>Saldo: <strong>{formatCurrency(hovered.actualCashBalance, currency)}</strong></span>
                </span>
              )}
              {showProtected && (
                <span className="text-emerald-300 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  <span>Protetta: <strong>{formatCurrency(hovered.protectedCash, currency)}</strong></span>
                </span>
              )}
              {showFree && (
                <span className={`${hovered.isDeficit ? 'text-rose-400' : 'text-amber-300'} flex items-center gap-1`}>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${hovered.isDeficit ? 'bg-rose-400' : 'bg-amber-400'}`}
                  />
                  <span>Libera: <strong>{formatCurrency(hovered.freeCashRaw, currency)}</strong></span>
                </span>
              )}
              {entityPots
                .filter(pot => visiblePotIds.includes(pot.id))
                .map(pot => (
                  <span key={`tip-${pot.id}`} className="text-slate-200 flex items-center gap-1">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: pot.color || '#6366f1' }}
                    />
                    <span className="max-w-[140px] truncate">{pot.name}:</span>
                    <strong>{formatCurrency(hovered.potBalances[pot.id] || 0, currency)}</strong>
                  </span>
                ))}
              {!showActual && !showProtected && !showFree && entityPots.filter(p => visiblePotIds.includes(p.id)).length === 0 && (
                <span className="text-slate-500 font-sans">Nessuna linea abilitata</span>
              )}
              {hovered.isDeficit && (
                <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-sans font-bold">
                  Deficit: {formatCurrency(hovered.coverageDeficit, currency)}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Deficit periods summary */}
      {deficitPeriods.length > 0 && (
        <div className="p-3 bg-rose-950/20 border border-rose-500/25 rounded-2xl space-y-1.5">
          <span className="text-[11px] font-bold text-rose-300 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Periodi di deficit rilevati ({deficitPeriods.length})</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {deficitPeriods.map((dp, i) => (
              <span
                key={`${dp.startDate}-${dp.endDate}-${i}`}
                className="text-[10px] font-mono px-2 py-1 rounded-lg bg-rose-950/50 border border-rose-500/30 text-rose-200"
              >
                {dp.startDate === dp.endDate
                  ? formatDateString(dp.startDate, lang)
                  : `${formatDateString(dp.startDate, lang)} → ${formatDateString(dp.endDate, lang)}`}
                {' · '}max -{formatCurrency(dp.maxDeficit, currency)}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
        <Info className="w-3 h-3 shrink-0" />
        <span>
          Le soglie e le regole vengono applicate rigorosamente a partire dalla rispettiva data di decorrenza (nessuna proiezione retroattiva arbitraria).
        </span>
      </p>
    </div>
  );
};

export const CashAllocationSection: React.FC<CashAllocationSectionProps> = ({
  selectedEntityId,
  entities,
  movements,
  projects,
  cashPots,
  cashAllocationEvents,
  movementTypeConfigs,
  savebackPrograms,
  singleSummary,
  aggregateSummary,
  onOpenModal,
  onSelectEntity,
  onEditMovement,
  onReorderPots,
  selectedCurrency,
  t,
  lang
}) => {
  const [chartExpanded, setChartExpanded] = useState(false);
  const [draggedPotId, setDraggedPotId] = useState<string | null>(null);
  const [dragOverPotId, setDragOverPotId] = useState<string | null>(null);

  const isAllMode = selectedEntityId === 'ALL';
  const currentEntity = useMemo(
    () => entities.find(e => e.id === selectedEntityId) || null,
    [entities, selectedEntityId]
  );

  const compatibility = useMemo(() => {
    if (!currentEntity) return { compatible: false as boolean, reason: undefined as string | undefined };
    const entMovements = movements.filter(m => m.entityId === currentEntity.id);
    return isEntityCashAllocationCompatible(currentEntity, entMovements);
  }, [currentEntity, movements]);

  // ALL view with no entities having virtual cash enabled yet -> show compact opt-in selector
  const compatibleEntities = useMemo(
    () =>
      entities.filter(e =>
        isEntityCashAllocationCompatible(
          e,
          movements.filter(m => m.entityId === e.id)
        ).compatible
      ),
    [entities, movements]
  );
  const [selectedInitEntityId, setSelectedInitEntityId] = useState<string>('');
  const effectiveInitEntityId =
    compatibleEntities.find(e => e.id === selectedInitEntityId)?.id || compatibleEntities[0]?.id || '';

  if (isAllMode && aggregateSummary.enabledEntitiesCount === 0) {
    if (compatibleEntities.length === 0) {
      return null;
    }
    return (
      <div className="bg-slate-900/40 border border-slate-800/80 border-dashed p-4 sm:p-5 rounded-3xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-emerald-400 shrink-0">
            <PiggyBank className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white">
              {t.cashAllocationTitle || 'Salvadanai virtuali'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Suddividi la liquidità di un conto compatibile in comparti virtuali (fondo emergenza, progetti, accumulatori rendimenti) senza alterare i flussi reali né le metriche TWRR/MWRR.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-end lg:self-center shrink-0">
          {compatibleEntities.length > 1 && (
            <select
              value={effectiveInitEntityId}
              onChange={e => setSelectedInitEntityId(e.target.value)}
              className="bg-slate-950/90 text-white border border-slate-800 text-xs px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-semibold cursor-pointer"
            >
              {compatibleEntities.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'INIT_WIZARD', entityId: effectiveInitEntityId })}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t.cashAllocationInitBtn || 'Inizializza salvadanai'}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'MANAGE', entityId: effectiveInitEntityId })}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-slate-700/60"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{t.cashAllocationManageBtn || 'Gestisci salvadanai'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Single entity view
  if (!isAllMode && currentEntity) {
    // Incompatible entity: show subtle explanatory note instead of disappearing silently
    if (!compatibility.compatible && !currentEntity.virtualCashConfig?.enabled) {
      return (
        <div className="bg-slate-900/30 border border-slate-800/70 px-4 py-3 rounded-2xl flex items-center gap-2.5 text-xs text-slate-400">
          <PiggyBank className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            <strong className="text-slate-300">{t.cashAllocationTitle || 'Salvadanai virtuali'} non disponibili per {currentEntity.name}:</strong>{' '}
            {compatibility.reason || 'entità non compatibile con la gestione di liquidità.'}
          </span>
        </div>
      );
    }

    // Compatible entity but feature disabled -> compact opt-in callout
    if (!currentEntity.virtualCashConfig?.enabled) {
      return (
        <div className="bg-slate-900/40 border border-slate-800/80 border-dashed p-4 sm:p-5 rounded-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-emerald-400 shrink-0">
              <PiggyBank className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                {t.cashAllocationTitle || 'Salvadanai virtuali'} — {currentEntity.name}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Suddividi la liquidità di questo conto in comparti virtuali (fondo emergenza, progetti, accumulatori rendimenti) senza alterare i flussi reali né le metriche TWRR/MWRR.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'INIT_WIZARD', entityId: currentEntity.id })}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t.cashAllocationInitBtn || 'Inizializza salvadanai'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'MANAGE', entityId: currentEntity.id })}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-slate-700/60"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{t.cashAllocationManageBtn || 'Gestisci'}</span>
            </button>
          </div>
        </div>
      );
    }
  }

  // Enabled rendering (Single OR Aggregate)
  const displayCurrency = !isAllMode && singleSummary ? singleSummary.currency : selectedCurrency;
  const status = !isAllMode && singleSummary ? singleSummary.status : aggregateSummary.status;
  const statusInfo = getStatusBadge(status);

  const actualCash = !isAllMode && singleSummary ? singleSummary.actualCashBalance : aggregateSummary.totalActualCashBalance;
  const protectedCash = !isAllMode && singleSummary ? singleSummary.protectedCash : aggregateSummary.totalProtectedCash;
  const spendableCash = !isAllMode && singleSummary ? singleSummary.spendableCash : aggregateSummary.totalSpendableCash;
  const coverageDeficit = !isAllMode && singleSummary ? singleSummary.coverageDeficit : aggregateSummary.totalCoverageDeficit;
  const coverageRatio = !isAllMode && singleSummary ? singleSummary.coverageRatio : aggregateSummary.coverageRatio;
  const freeCashRaw = !isAllMode && singleSummary ? singleSummary.freeCashRaw : null;

  // Distribution bar percentages (relative to max(actualCash, protectedCash) so deficit is visible)
  const fixedTotal = !isAllMode && singleSummary
    ? singleSummary.fixedReservesTotal
    : aggregateSummary.entities.reduce((s, e) => s + e.fixedReservesTotal, 0);
  const projectTotal = !isAllMode && singleSummary
    ? singleSummary.projectPotsTotal
    : aggregateSummary.entities.reduce((s, e) => s + e.projectPotsTotal, 0);
  const yieldTotal = !isAllMode && singleSummary
    ? singleSummary.yieldAccumulatorsTotal
    : aggregateSummary.entities.reduce((s, e) => s + e.yieldAccumulatorsTotal, 0);

  const barBase = Math.max(actualCash, protectedCash, 1);
  const fixedPct = Math.max(0, (fixedTotal / barBase) * 100);
  const projectPct = Math.max(0, (projectTotal / barBase) * 100);
  const yieldPct = Math.max(0, (yieldTotal / barBase) * 100);
  const freePct = Math.max(0, (spendableCash / barBase) * 100);

  return (
    <div className="bg-slate-900/50 border border-slate-800/80 p-5 sm:p-6 rounded-3xl space-y-5 shadow-sm backdrop-blur-md">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/70 pb-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-extrabold text-sm sm:text-base text-white tracking-tight flex items-center gap-2">
              <PiggyBank className="w-4 h-4 text-emerald-400" />
              <span>{t.cashAllocationTitle || 'Allocazione della liquidità'}</span>
            </h3>
            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusInfo.className}`}>
              {statusInfo.icon}
              <span>{statusInfo.label}</span>
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {isAllMode
              ? `Vista aggregata su ${aggregateSummary.enabledEntitiesCount} ${aggregateSummary.enabledEntitiesCount === 1 ? 'entità abilitata' : 'entità abilitate'} (nessuna compensazione automatica tra conti).`
              : `Suddivisione virtuale interna su ${currentEntity?.name}${singleSummary?.effectiveDate ? ` · decorrenza dal ${formatDateString(singleSummary.effectiveDate, lang)}` : ''}.`}
          </p>
        </div>

        {/* Actions (single entity) */}
        {!isAllMode && currentEntity && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'POT_FORM', entityId: currentEntity.id })}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.cashAllocationNewPotBtn || 'Nuovo salvadanaio'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'REALLOCATE', entityId: currentEntity.id })}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/60 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400" />
              <span>{t.cashAllocationReallocateBtn || 'Rialloca liquidità'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'HISTORY', entityId: currentEntity.id })}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/60 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-indigo-400" />
              <span>{t.cashAllocationHistoryBtn || 'Storico allocazioni'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'MANAGE', entityId: currentEntity.id })}
              className="px-3 py-1.5 bg-slate-950/80 hover:bg-slate-800 text-slate-300 border border-slate-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-slate-400" />
              <span>{t.cashAllocationManageBtn || 'Gestisci salvadanai'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Warning Banners */}
      {isAllMode && aggregateSummary.hasAnyCrossEntityOffsetRisk && (
        <div className="p-3 bg-amber-950/25 border border-amber-500/35 rounded-2xl flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Attenzione — nessuna compensazione tra conti:</strong> uno o più conti presentano un deficit di copertura mentre altri dispongono di liquidità libera. I saldi non vengono compensati automaticamente tra entità distinte.
          </p>
        </div>
      )}

      {!isAllMode && singleSummary && !singleSummary.reconciliation.isReliable && (
        <div className="p-3 bg-amber-950/25 border border-amber-500/35 rounded-2xl flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold">Saldo effettivo da verificare ({singleSummary.reconciliation.reconciliationStatus})</p>
            <p className="text-amber-200/90 leading-relaxed">
              {singleSummary.reconciliation.warningMessage}
            </p>
          </div>
        </div>
      )}

      {!isAllMode && singleSummary && singleSummary.coverageDeficit > 0.005 && (
        <div className="p-3 bg-rose-950/30 border border-rose-500/40 rounded-2xl flex items-start gap-2.5 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Deficit di copertura di {formatCurrency(singleSummary.coverageDeficit, displayCurrency)}:</strong> il saldo effettivo è inferiore alle riserve richieste. I salvadanai <strong>non vengono ridotti automaticamente</strong>: reintegra la liquidità oppure modifica esplicitamente una soglia/riallocazione.
          </p>
        </div>
      )}

      {!isAllMode && singleSummary && singleSummary.reconciliation.reinvestedSavebackExcluded > 0 && (
        <div className="p-2.5 bg-violet-950/20 border border-violet-500/25 rounded-2xl flex items-center gap-2 text-[11px] text-violet-200">
          <Info className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          <span>
            {(singleSummary.reconciliation.reinvestedSavebackOffsetAmount || 0) > 0
              ? (
                <>
                  <strong>{formatCurrency(singleSummary.reconciliation.reinvestedSavebackExcluded, displayCurrency)}</strong> di benefici Saveback/Cashback già reinvestiti compensati con <strong>{formatCurrency(singleSummary.reconciliation.reinvestedSavebackOffsetAmount || 0, displayCurrency)}</strong> di acquisti automatici (nessun doppio addebito sul saldo spendibile).
                </>
              ) : (
                <>
                  Esclusi <strong>{formatCurrency(singleSummary.reconciliation.reinvestedSavebackExcluded, displayCurrency)}</strong> di benefici Saveback/Cashback già reinvestiti (non contabilizzati come liquidità spendibile).
                </>
              )}
          </span>
        </div>
      )}

      {!isAllMode && singleSummary && singleSummary.ambiguousMovements.length > 0 && (
        <div className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-2xl space-y-2 text-xs">
          <div className="flex items-center gap-2 text-amber-300 font-bold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {singleSummary.ambiguousMovements.length} {singleSummary.ambiguousMovements.length === 1 ? 'movimento richiede' : 'movimenti richiedono'} ripartizione esplicita
            </span>
          </div>
          <p className="text-[11px] text-amber-200/80">
            Per evitare duplicazioni contabili, i movimenti associati a più progetti o più accumulatori non vengono allocati automaticamente.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {singleSummary.ambiguousMovements.slice(0, 6).map(m => (
              <button
                key={m.id}
                type="button"
                onClick={() => onEditMovement(m)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-amber-500/30 text-amber-200 text-[11px] font-mono transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>{formatDateString(m.date, lang)}</span>
                <span>·</span>
                <span>{formatCurrency(Math.abs(m.amount || m.netReturn || 0), displayCurrency)}</span>
                <Edit className="w-3 h-3" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 5 Dedicated KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-3.5 bg-slate-950/70 border border-slate-800/80 rounded-2xl">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {t.cashAllocationActualCash || 'Saldo effettivo'}
          </span>
          <span className={`text-base sm:text-lg font-black font-mono block mt-1 ${actualCash < 0 ? 'text-rose-400' : 'text-sky-400'}`}>
            {formatCurrency(actualCash, displayCurrency)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            Indipendente dal toggle commissioni
          </span>
        </div>

        <div className="p-3.5 bg-slate-950/70 border border-slate-800/80 rounded-2xl">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {t.cashAllocationProtectedCash || 'Liquidità protetta'}
          </span>
          <span className="text-base sm:text-lg font-black font-mono text-emerald-400 block mt-1">
            {formatCurrency(protectedCash, displayCurrency)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5 font-mono">
            R:{Math.round(fixedTotal)} · P:{Math.round(projectTotal)} · I:{Math.round(yieldTotal)}
          </span>
        </div>

        <div className="p-3.5 bg-slate-950/70 border border-slate-800/80 rounded-2xl">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {t.cashAllocationFreeCash || 'Liquidità spendibile'}
          </span>
          <span className={`text-base sm:text-lg font-black font-mono block mt-1 ${spendableCash > 0 ? 'text-white' : 'text-slate-400'}`}>
            {formatCurrency(spendableCash, displayCurrency)}
          </span>
          {freeCashRaw !== null && freeCashRaw < -0.005 ? (
            <span className="text-[10px] text-rose-400 font-mono block mt-0.5">
              Contabile: {formatCurrency(freeCashRaw, displayCurrency)}
            </span>
          ) : (
            <span className="text-[10px] text-slate-500 block mt-0.5">
              Sempre ≥ 0
            </span>
          )}
        </div>

        <div className={`p-3.5 border rounded-2xl ${coverageDeficit > 0.005 ? 'bg-rose-950/25 border-rose-500/35' : 'bg-slate-950/70 border-slate-800/80'}`}>
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {t.cashAllocationDeficit || 'Da reintegrare'}
          </span>
          <span className={`text-base sm:text-lg font-black font-mono block mt-1 ${coverageDeficit > 0.005 ? 'text-rose-400' : 'text-slate-500'}`}>
            {formatCurrency(coverageDeficit, displayCurrency)}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {coverageDeficit > 0.005 ? 'Deficit riserve' : 'Nessuno scoperto'}
          </span>
        </div>

        <div className="p-3.5 bg-slate-950/70 border border-slate-800/80 rounded-2xl col-span-2 lg:col-span-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {t.cashAllocationCoverage || 'Copertura riserve'}
          </span>
          <span className={`text-base sm:text-lg font-black font-mono block mt-1 ${
            coverageRatio === null
              ? 'text-slate-400'
              : coverageRatio >= 1
                ? 'text-emerald-400'
                : 'text-rose-400'
          }`}>
            {coverageRatio === null ? '—' : `${(coverageRatio * 100).toFixed(1)}%`}
          </span>
          <span className="text-[10px] text-slate-500 block mt-0.5">
            {coverageRatio === null ? 'Nessuna riserva richiesta' : `${formatCurrency(Math.min(protectedCash, Math.max(0, actualCash)), displayCurrency)} coperti`}
          </span>
        </div>
      </div>

      {/* Stacked Distribution Bar */}
      {(protectedCash > 0 || spendableCash > 0) && (
        <div className="space-y-2">
          <div className="w-full h-3.5 rounded-full bg-slate-950 border border-slate-800 overflow-hidden flex">
            {fixedPct > 0 && (
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${fixedPct}%` }}
                title={`Riserve fisse: ${formatCurrency(fixedTotal, displayCurrency)}`}
              />
            )}
            {projectPct > 0 && (
              <div
                className="h-full bg-sky-500 transition-all duration-300"
                style={{ width: `${projectPct}%` }}
                title={`Accantonamenti progetti: ${formatCurrency(projectTotal, displayCurrency)}`}
              />
            )}
            {yieldPct > 0 && (
              <div
                className="h-full bg-indigo-500 transition-all duration-300"
                style={{ width: `${yieldPct}%` }}
                title={`Accumulatori rendimenti: ${formatCurrency(yieldTotal, displayCurrency)}`}
              />
            )}
            {freePct > 0 && (
              <div
                className="h-full bg-slate-600 transition-all duration-300"
                style={{ width: `${freePct}%` }}
                title={`Liquidità libera: ${formatCurrency(spendableCash, displayCurrency)}`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              Riserve fisse: <strong className="font-mono text-slate-200">{formatCurrency(fixedTotal, displayCurrency)}</strong>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" />
              Progetti: <strong className="font-mono text-slate-200">{formatCurrency(projectTotal, displayCurrency)}</strong>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" />
              Rendimenti: <strong className="font-mono text-slate-200">{formatCurrency(yieldTotal, displayCurrency)}</strong>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />
              Libera: <strong className="font-mono text-slate-200">{formatCurrency(spendableCash, displayCurrency)}</strong>
            </span>
            {coverageDeficit > 0.005 && (
              <span className="flex items-center gap-1.5 text-rose-400 font-bold">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                Deficit: <strong className="font-mono">-{formatCurrency(coverageDeficit, displayCurrency)}</strong>
              </span>
            )}
          </div>
        </div>
      )}

      {/* ALL MODE: Per-entity breakdown */}
      {isAllMode && (
        <div className="space-y-2.5 pt-2 border-t border-slate-800/60">
          <h4 className="text-xs font-extrabold text-slate-300 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            <span>Dettaglio per entità (copertura indipendente)</span>
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {aggregateSummary.entities.map(es => {
              const badge = getStatusBadge(es.status);
              return (
                <div
                  key={es.entityId}
                  className="p-4 bg-slate-950/60 border border-slate-800/80 rounded-2xl space-y-2.5 hover:border-slate-700 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs text-white truncate">{es.entityName}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${badge.className}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                    <div>
                      <span className="text-slate-500 font-sans block">Saldo</span>
                      <span className="text-sky-300 font-bold">{formatCurrency(es.actualCashBalance, es.currency)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 font-sans block">Protetta</span>
                      <span className="text-emerald-300 font-bold">{formatCurrency(es.protectedCash, es.currency)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 font-sans block">Spendibile</span>
                      <span className="text-white font-bold">{formatCurrency(es.spendableCash, es.currency)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 font-sans block">Deficit</span>
                      <span className={es.coverageDeficit > 0.005 ? 'text-rose-400 font-bold' : 'text-slate-500'}>
                        {formatCurrency(es.coverageDeficit, es.currency)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectEntity(es.entityId)}
                    className="w-full py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-300 hover:text-white transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Gestisci salvadanai</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SINGLE ENTITY MODE: Individual Pots Grid */}
      {!isAllMode && singleSummary && currentEntity && (
        <div className="space-y-3 pt-2 border-t border-slate-800/60">
          {singleSummary.pots.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 bg-slate-950/30 border border-slate-800/60 border-dashed rounded-2xl space-y-2">
              <PiggyBank className="w-6 h-6 mx-auto text-slate-500" />
              <p>Nessun salvadanaio attivo configurato per questa entità.</p>
              <button
                type="button"
                onClick={() => onOpenModal({ type: 'POT_FORM', entityId: currentEntity.id })}
                className="text-emerald-400 hover:text-emerald-300 font-bold underline cursor-pointer"
              >
                Crea il primo salvadanaio
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {singleSummary.pots.map(ps => {
                const { pot, amount, effectiveCoverage, shortfall, goalProgressPct, lastActivityDate } = ps;
                const linkedProject = pot.projectId ? projects.find(p => p.id === pot.projectId) : null;
                const hasPotShortfall = shortfall !== null && shortfall > 0.005;
                const canReorder = Boolean(onReorderPots && singleSummary.pots.length > 1);
                const isDragged = draggedPotId === pot.id;
                const isDragOver = dragOverPotId === pot.id && draggedPotId !== pot.id;

                const handleDropOnPot = async (e: React.DragEvent) => {
                  e.preventDefault();
                  setDragOverPotId(null);
                  const sourceId = draggedPotId || e.dataTransfer.getData('text/plain');
                  setDraggedPotId(null);
                  if (!onReorderPots || !sourceId || sourceId === pot.id) return;
                  const ids = singleSummary.pots.map(p => p.pot.id);
                  const fromIdx = ids.indexOf(sourceId);
                  const toIdx = ids.indexOf(pot.id);
                  if (fromIdx === -1 || toIdx === -1) return;
                  const nextIds = [...ids];
                  const [moved] = nextIds.splice(fromIdx, 1);
                  nextIds.splice(toIdx, 0, moved);
                  await onReorderPots(currentEntity.id, nextIds);
                };

                return (
                  <div
                    key={pot.id}
                    draggable={canReorder}
                    onDragStart={e => {
                      if (!canReorder) return;
                      setDraggedPotId(pot.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', pot.id);
                    }}
                    onDragOver={e => {
                      if (!canReorder || !draggedPotId || draggedPotId === pot.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDragOverPotId(pot.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverPotId === pot.id) setDragOverPotId(null);
                    }}
                    onDrop={handleDropOnPot}
                    onDragEnd={() => {
                      setDraggedPotId(null);
                      setDragOverPotId(null);
                    }}
                    className={`p-4 bg-slate-950/60 border rounded-2xl flex flex-col justify-between gap-3 transition ${
                      isDragOver
                        ? 'border-emerald-400 ring-2 ring-emerald-500/30'
                        : hasPotShortfall
                        ? 'border-rose-500/40'
                        : 'border-slate-800/80 hover:border-slate-700'
                    } ${isDragged ? 'opacity-50' : ''}`}
                  >
                    <div className="space-y-2.5">
                      {/* Top row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {canReorder && (
                            <span
                              className="text-slate-600 hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0 -ml-1"
                              title="Trascina per riordinare"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <div
                            className="p-2 rounded-xl border shrink-0"
                            style={{
                              backgroundColor: `${pot.color || '#10b981'}1f`,
                              borderColor: `${pot.color || '#10b981'}55`,
                              color: pot.color || '#10b981'
                            }}
                          >
                            {getPotTypeIcon(pot.type, 'w-4 h-4')}
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-extrabold text-sm text-white truncate">{pot.name}</h4>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="text-[10px] font-semibold text-slate-400">
                                {getPotTypeLabel(pot.type)}
                              </span>
                              {pot.priority !== undefined && pot.priority !== null && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-900 border border-slate-700 text-slate-300 font-mono">
                                  P{pot.priority}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenModal({ type: 'REALLOCATE', entityId: currentEntity.id, defaultSource: pot.id })
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition cursor-pointer"
                            title="Rialloca da/verso questo salvadanaio"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenModal({ type: 'HISTORY', entityId: currentEntity.id, filterPotId: pot.id })
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-slate-800 transition cursor-pointer"
                            title="Storico eventi"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenModal({ type: 'POT_FORM', entityId: currentEntity.id, editPotId: pot.id })
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                            title="Modifica salvadanaio"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Linked project badge */}
                      {linkedProject && (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md border"
                          style={{
                            backgroundColor: `${linkedProject.color || '#10b981'}18`,
                            borderColor: `${linkedProject.color || '#10b981'}45`,
                            color: linkedProject.color || '#34d399'
                          }}
                        >
                          <FolderKanban className="w-2.5 h-2.5" />
                          <span>{linkedProject.name}</span>
                          {linkedProject.isArchived && <span className="opacity-70">(Arch.)</span>}
                        </span>
                      )}

                      {/* Amount & Coverage */}
                      <div className="flex items-baseline justify-between gap-2 pt-1">
                        <div>
                          <span className="text-[10px] text-slate-500 block">
                            {pot.type === 'FIXED_RESERVE' ? 'Soglia richiesta' : 'Saldo virtuale'}
                          </span>
                          <span className="text-lg font-black font-mono text-white">
                            {formatCurrency(amount, displayCurrency)}
                          </span>
                        </div>

                        {singleSummary.coverageDeficit > 0.005 && (
                          <div className="text-right">
                            {effectiveCoverage !== null ? (
                              <>
                                <span className="text-[10px] text-slate-500 block">Copertura (priorità)</span>
                                <span className={`text-xs font-mono font-bold ${hasPotShortfall ? 'text-rose-400' : 'text-emerald-400'}`}>
                                  {formatCurrency(effectiveCoverage, displayCurrency)}
                                  {hasPotShortfall ? ` (-${formatCurrency(shortfall || 0, displayCurrency)})` : ''}
                                </span>
                              </>
                            ) : (
                              <span className="text-[10px] text-rose-300 font-semibold">
                                Deficit globale conto
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Project pot goal progress */}
                      {pot.type === 'PROJECT_POT' && pot.targetGoalAmount && pot.targetGoalAmount > 0 && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className="text-slate-400">
                              Obiettivo: {formatCurrency(pot.targetGoalAmount, displayCurrency)}
                            </span>
                            <span className="font-bold text-sky-300">
                              {Math.min(999, goalProgressPct || 0).toFixed(1)}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.min(100, goalProgressPct || 0)}%`,
                                backgroundColor: pot.color || '#0ea5e9'
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {pot.description && (
                        <p className="text-[11px] text-slate-400 line-clamp-2">{pot.description}</p>
                      )}
                    </div>

                    {/* Footer meta */}
                    <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between text-[10px] text-slate-500 font-mono">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>{lastActivityDate ? `Ult.: ${formatDateString(lastActivityDate, lang)}` : '—'}</span>
                      </span>
                      {pot.targetDate && (
                        <span className="text-slate-400">
                          Scad.: {formatDateString(pot.targetDate, lang)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Collapsible Historical Analysis Chart */}
          <div className="pt-3 border-t border-slate-800/60">
            <button
              type="button"
              onClick={() => setChartExpanded(v => !v)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950/50 hover:bg-slate-900 border border-slate-800/80 text-xs font-bold text-slate-200 transition cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <span>Analisi storica salvadanai</span>
              </span>
              {chartExpanded ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {chartExpanded && (
              <div className="mt-3 animate-fade-in">
                <CashAllocationHistoryChart
                  entity={currentEntity}
                  movements={movements}
                  cashPots={cashPots}
                  cashAllocationEvents={cashAllocationEvents}
                  movementTypeConfigs={movementTypeConfigs}
                  savebackPrograms={savebackPrograms}
                  currency={displayCurrency}
                  lang={lang}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
