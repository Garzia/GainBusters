/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modali operative per la gestione dei Salvadanai virtuali (Virtual Cash Allocation):
 * - Wizard di Inizializzazione guidata (entità esistenti con storico)
 * - Creazione / Modifica Salvadanaio (FIXED_RESERVE, PROJECT_POT, YIELD_ACCUMULATOR)
 * - Riallocazione virtuale atomica tra comparti
 * - Storico eventi di allocazione virtuale
 * - Gestione generale salvadanai dell'entità (attivazione, archiviazione, priorità)
 */

import React, { useMemo, useState } from 'react';
import {
  X,
  PiggyBank,
  ShieldCheck,
  TrendingUp,
  ArrowLeftRight,
  History,
  Settings2,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Archive,
  ArchiveRestore,
  Edit,
  Calendar,
  Sparkles,
  Info,
  FolderKanban,
  Sliders,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import {
  CashAllocationEvent,
  CashPot,
  CashPotType,
  DBState,
  NonTickerEntity,
  NonTickerMovement,
  NonTickerMovementTypeConfig,
  NonTickerProject,
  SavebackProgramConfig
} from '../types.ts';
import {
  AllocationHistoryOrigin,
  AllocationHistoryOriginFilter,
  EntityCashAllocationSummary,
  buildEntityAllocationHistoryEntries,
  calculateEntityCashAllocation,
  generateCashId,
  reorderEntityCashPots,
  roundMoney,
  sortCashPots,
  validateReallocation
} from '../utils/cashAllocation.ts';
import { ModalPortal } from './ModalPortal.tsx';
import { formatCurrency } from '../App.tsx';
import { formatDateString } from '../utils.ts';

export const POT_COLORS = [
  '#10b981', // emerald
  '#0ea5e9', // sky
  '#6366f1', // indigo
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#14b8a6', // teal
  '#f43f5e', // rose
  '#84cc16'  // lime
];

export type CashModalMode =
  | null
  | { type: 'INIT_WIZARD'; entityId: string }
  | { type: 'POT_FORM'; entityId: string; editPotId?: string }
  | { type: 'REALLOCATE'; entityId: string; defaultSource?: string; defaultTarget?: string }
  | { type: 'HISTORY'; entityId: string; filterPotId?: string }
  | { type: 'MANAGE'; entityId: string };

interface CashAllocationModalsProps {
  mode: CashModalMode;
  onClose: () => void;
  db: DBState;
  entities: NonTickerEntity[];
  movements: NonTickerMovement[];
  projects: NonTickerProject[];
  movementTypeConfigs: NonTickerMovementTypeConfig[];
  savebackPrograms: SavebackProgramConfig[];
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  lang: string;
}

export const getPotTypeLabel = (type: CashPotType): string => {
  switch (type) {
    case 'FIXED_RESERVE':
      return 'Riserva fissa';
    case 'PROJECT_POT':
      return 'Accantonamento dinamico';
    case 'YIELD_ACCUMULATOR':
      return 'Accumulatore rendimenti';
  }
};

export const getPotTypeIcon = (type: CashPotType, className = 'w-4 h-4') => {
  switch (type) {
    case 'FIXED_RESERVE':
      return <ShieldCheck className={className} />;
    case 'PROJECT_POT':
      return <PiggyBank className={className} />;
    case 'YIELD_ACCUMULATOR':
      return <TrendingUp className={className} />;
  }
};

export const getEventTypeLabel = (type: CashAllocationEvent['type']): string => {
  switch (type) {
    case 'INITIAL_ALLOCATION':
      return 'Allocazione iniziale';
    case 'ALLOCATE':
      return 'Accantonamento';
    case 'RELEASE':
      return 'Rilascio / Utilizzo';
    case 'REALLOCATE':
      return 'Riallocazione';
    case 'MOVEMENT_ALLOCATION':
      return 'Associazione movimento';
    case 'YIELD_ALLOCATION':
      return 'Accredito rendimento';
    case 'TARGET_ADJUSTMENT':
      return 'Variazione soglia';
    default:
      return type;
  }
};

export const CashAllocationModals: React.FC<CashAllocationModalsProps> = ({
  mode,
  onClose,
  db,
  entities,
  movements,
  projects,
  movementTypeConfigs,
  savebackPrograms,
  onSaveDb,
  lang
}) => {
  if (!mode) return null;
  const entity = entities.find(e => e.id === mode.entityId);
  if (!entity) return null;

  const cashPots = db.cashPots || [];
  const cashEvents = db.cashAllocationEvents || [];
  const summary = calculateEntityCashAllocation(
    entity,
    movements,
    cashPots,
    cashEvents,
    movementTypeConfigs,
    undefined,
    savebackPrograms
  );

  if (mode.type === 'INIT_WIZARD') {
    return (
      <InitWizardModal
        entity={entity}
        summary={summary}
        projects={projects}
        db={db}
        onSaveDb={onSaveDb}
        onClose={onClose}
        lang={lang}
      />
    );
  }

  if (mode.type === 'POT_FORM') {
    const existingPot = mode.editPotId ? cashPots.find(p => p.id === mode.editPotId) : undefined;
    return (
      <PotFormModal
        entity={entity}
        summary={summary}
        existingPot={existingPot}
        projects={projects}
        db={db}
        onSaveDb={onSaveDb}
        onClose={onClose}
        lang={lang}
      />
    );
  }

  if (mode.type === 'REALLOCATE') {
    return (
      <ReallocateModal
        entity={entity}
        summary={summary}
        defaultSource={mode.defaultSource}
        defaultTarget={mode.defaultTarget}
        db={db}
        onSaveDb={onSaveDb}
        onClose={onClose}
        lang={lang}
      />
    );
  }

  if (mode.type === 'HISTORY') {
    return (
      <HistoryModal
        entity={entity}
        pots={sortCashPots(cashPots.filter(p => p.entityId === entity.id))}
        events={cashEvents.filter(ev => ev.entityId === entity.id)}
        movements={movements.filter(m => m.entityId === entity.id)}
        movementTypeConfigs={movementTypeConfigs}
        summary={summary}
        initialFilterPotId={mode.filterPotId}
        db={db}
        onSaveDb={onSaveDb}
        onClose={onClose}
        lang={lang}
      />
    );
  }

  if (mode.type === 'MANAGE') {
    return (
      <ManagePotsModal
        entity={entity}
        summary={summary}
        allEntityPots={sortCashPots(cashPots.filter(p => p.entityId === entity.id))}
        projects={projects}
        db={db}
        onSaveDb={onSaveDb}
        onClose={onClose}
        lang={lang}
      />
    );
  }

  return null;
};

/* ================= 1. GUIDED INITIALIZATION WIZARD ================= */
const InitWizardModal: React.FC<{
  entity: NonTickerEntity;
  summary: EntityCashAllocationSummary;
  projects: NonTickerProject[];
  db: DBState;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  onClose: () => void;
  lang: string;
}> = ({ entity, summary, projects, db, onSaveDb, onClose, lang }) => {
  const todayStr = new Date().toISOString().substring(0, 10);
  const currency = entity.currency || 'EUR';

  const [effectiveDate, setEffectiveDate] = useState<string>(todayStr);
  const [emergencyName, setEmergencyName] = useState<string>('Fondo emergenza');
  const [emergencyAmount, setEmergencyAmount] = useState<string>('');
  const [enableYieldPot, setEnableYieldPot] = useState<boolean>(true);
  const [yieldPotName, setYieldPotName] = useState<string>('Interessi netti');
  const [yieldInitialAmount, setYieldInitialAmount] = useState<string>('0');
  const [selectedProjectDrafts, setSelectedProjectDrafts] = useState<
    Array<{ projectId: string; name: string; initialAmount: string; targetGoal: string; autoLink: boolean }>
  >([]);
  const [isSaving, setIsSaving] = useState(false);

  const activeProjects = projects.filter(p => !p.isArchived);

  const toggleProjectDraft = (proj: NonTickerProject) => {
    setSelectedProjectDrafts(prev => {
      if (prev.some(d => d.projectId === proj.id)) {
        return prev.filter(d => d.projectId !== proj.id);
      }
      return [
        ...prev,
        {
          projectId: proj.id,
          name: proj.name,
          initialAmount: '',
          targetGoal: '',
          autoLink: true
        }
      ];
    });
  };

  const parsedEmergency = Math.max(0, parseFloat(emergencyAmount.replace(',', '.')) || 0);
  const parsedYield = enableYieldPot ? Math.max(0, parseFloat(yieldInitialAmount.replace(',', '.')) || 0) : 0;
  const parsedProjectsTotal = selectedProjectDrafts.reduce(
    (s, d) => s + Math.max(0, parseFloat(d.initialAmount.replace(',', '.')) || 0),
    0
  );

  const previewProtected = roundMoney(parsedEmergency + parsedYield + parsedProjectsTotal);
  const previewFreeRaw = roundMoney(summary.actualCashBalance - previewProtected);
  const previewSpendable = roundMoney(Math.max(0, previewFreeRaw));
  const previewDeficit = roundMoney(Math.max(0, -previewFreeRaw));

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const newPots: CashPot[] = [];
      const newEvents: CashAllocationEvent[] = [];
      let yieldPotId: string | undefined;

      // 1. Fixed reserve (Emergency fund) if name & amount > 0
      if (parsedEmergency > 0) {
        const potId = generateCashId('pot');
        newPots.push({
          id: potId,
          entityId: entity.id,
          name: emergencyName.trim() || 'Fondo emergenza',
          description: 'Soglia minima di liquidità da preservare',
          type: 'FIXED_RESERVE',
          currency,
          color: '#10b981',
          icon: 'shield',
          fixedReserveAmount: roundMoney(parsedEmergency),
          createdAt: nowIso,
          effectiveDate
        });
        newEvents.push({
          id: generateCashId('cev'),
          entityId: entity.id,
          date: effectiveDate,
          type: 'INITIAL_ALLOCATION',
          amount: roundMoney(parsedEmergency),
          sourcePotId: 'FREE_CASH',
          targetPotId: potId,
          notes: 'Inizializzazione soglia riserva fissa',
          createdAt: nowIso
        });
      }

      // 2. Project pots
      selectedProjectDrafts.forEach((draft, idx) => {
        const initAmt = roundMoney(Math.max(0, parseFloat(draft.initialAmount.replace(',', '.')) || 0));
        const goalAmt = parseFloat(draft.targetGoal.replace(',', '.'));
        const proj = projects.find(p => p.id === draft.projectId);
        const potId = generateCashId('pot');
        newPots.push({
          id: potId,
          entityId: entity.id,
          name: draft.name.trim() || proj?.name || 'Progetto',
          type: 'PROJECT_POT',
          currency,
          color: proj?.color || POT_COLORS[(idx + 1) % POT_COLORS.length],
          icon: 'piggy',
          projectId: draft.projectId,
          targetGoalAmount: !isNaN(goalAmt) && goalAmt > 0 ? roundMoney(goalAmt) : undefined,
          autoRules: draft.autoLink
            ? { projectId: draft.projectId, mode: 'BOTH' }
            : undefined,
          createdAt: nowIso,
          effectiveDate
        });
        if (initAmt > 0) {
          newEvents.push({
            id: generateCashId('cev'),
            entityId: entity.id,
            date: effectiveDate,
            type: 'INITIAL_ALLOCATION',
            amount: initAmt,
            sourcePotId: 'FREE_CASH',
            targetPotId: potId,
            notes: `Accantonamento iniziale per ${draft.name}`,
            createdAt: nowIso
          });
        }
      });

      // 3. Yield accumulator (only historical interest STILL in cash!)
      if (enableYieldPot) {
        const potId = generateCashId('pot');
        yieldPotId = potId;
        newPots.push({
          id: potId,
          entityId: entity.id,
          name: yieldPotName.trim() || 'Interessi netti',
          description: 'Accumulatore dei rendimenti netti effettivamente accreditati',
          type: 'YIELD_ACCUMULATOR',
          currency,
          color: '#6366f1',
          icon: 'trending',
          autoRules: { includeReturns: true },
          createdAt: nowIso,
          effectiveDate
        });
        if (parsedYield > 0) {
          newEvents.push({
            id: generateCashId('cev'),
            entityId: entity.id,
            date: effectiveDate,
            type: 'INITIAL_ALLOCATION',
            amount: roundMoney(parsedYield),
            sourcePotId: 'FREE_CASH',
            targetPotId: potId,
            notes: 'Interessi netti storici residui ancora presenti in liquidità',
            createdAt: nowIso
          });
        }
      }

      const updatedEntities = (db.nonTickerEntities || []).map(ent =>
        ent.id === entity.id
          ? {
              ...ent,
              virtualCashConfig: {
                enabled: true,
                effectiveDate,
                initializedAt: nowIso,
                reconciledBalanceAtInit: summary.actualCashBalance,
                autoAllocateYieldsToPotId: yieldPotId
              }
            }
          : ent
      );

      await onSaveDb({
        ...db,
        nonTickerEntities: updatedEntities,
        cashPots: [...(db.cashPots || []), ...newPots],
        cashAllocationEvents: [...(db.cashAllocationEvents || []), ...newEvents]
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ModalPortal isOpen>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-2xl w-full max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar space-y-5">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="p-2 bg-emerald-500/10 rounded-xl text-emerald-400 border border-emerald-500/20">
                <Sparkles className="w-5 h-5" />
              </span>
              <div>
                <h3 className="font-extrabold text-base text-white">
                  Inizializza Salvadanai virtuali — {entity.name}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Procedura guidata non distruttiva: i movimenti storici e le metriche di performance restano invariati.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleConfirm} className="space-y-4 text-xs">
            {/* Step 1 & 2: Actual Balance & Effective Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-950/70 border border-slate-800 p-3.5 rounded-2xl">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  1. Saldo effettivo corrente
                </span>
                <span className="text-xl font-black font-mono text-white">
                  {formatCurrency(summary.actualCashBalance, currency)}
                </span>
                {!summary.reconciliation.isReliable && (
                  <p className="text-[10px] text-amber-400 mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>{summary.reconciliation.warningMessage}</span>
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-emerald-400" />
                  <span>2. Data di decorrenza *</span>
                </label>
                <input
                  type="date"
                  required
                  value={effectiveDate}
                  onChange={e => setEffectiveDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 px-3 py-2 rounded-xl text-white font-mono"
                />
                <p className="text-[10px] text-slate-500">
                  I movimenti precedenti non verranno ricalcolati retroattivamente.
                </p>
              </div>
            </div>

            {/* Step 3: Emergency Fund (Fixed Reserve) */}
            <div className="bg-slate-950/60 border border-slate-800 p-3.5 rounded-2xl space-y-2.5">
              <div className="flex items-center gap-2 font-bold text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                <span>3. Riserva fissa (es. Fondo emergenza)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={emergencyName}
                  onChange={e => setEmergencyName(e.target.value)}
                  placeholder="Nome riserva fissa"
                  className="bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={emergencyAmount}
                  onChange={e => setEmergencyAmount(e.target.value)}
                  placeholder={`Importo minimo (${currency})`}
                  className="bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                />
              </div>
            </div>

            {/* Step 4 & 5: Project Pots */}
            <div className="bg-slate-950/60 border border-slate-800 p-3.5 rounded-2xl space-y-2.5">
              <div className="flex items-center gap-2 font-bold text-sky-400">
                <FolderKanban className="w-4 h-4" />
                <span>4-5. Salvadanai collegati ai Progetti esistenti</span>
              </div>
              {activeProjects.length === 0 ? (
                <p className="text-[11px] text-slate-500 italic">
                  Nessun progetto attivo presente. Potrai creare salvadanai di progetto anche in seguito.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {activeProjects.map(p => {
                      const active = selectedProjectDrafts.some(d => d.projectId === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleProjectDraft(p)}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                            active
                              ? 'bg-slate-800 text-white border-emerald-500/60'
                              : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: p.color || '#0ea5e9' }}
                          />
                          <span>{p.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedProjectDrafts.map((draft, idx) => (
                    <div
                      key={draft.projectId}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-800/70"
                    >
                      <div className="flex items-center text-white font-semibold truncate">
                        {draft.name}
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={draft.initialAmount}
                        onChange={e => {
                          const next = [...selectedProjectDrafts];
                          next[idx] = { ...next[idx], initialAmount: e.target.value };
                          setSelectedProjectDrafts(next);
                        }}
                        placeholder={`Già accantonato (${currency})`}
                        className="bg-slate-900 border border-slate-800 px-2.5 py-1.5 rounded-lg text-white font-mono"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={draft.targetGoal}
                        onChange={e => {
                          const next = [...selectedProjectDrafts];
                          next[idx] = { ...next[idx], targetGoal: e.target.value };
                          setSelectedProjectDrafts(next);
                        }}
                        placeholder={`Obiettivo opzionale (${currency})`}
                        className="bg-slate-900 border border-slate-800 px-2.5 py-1.5 rounded-lg text-white font-mono"
                      />
                    </div>
                  ))}
                </>
              )}
            </div>

            {/* Step 6: Yield Accumulator */}
            <div className="bg-slate-950/60 border border-slate-800 p-3.5 rounded-2xl space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="flex items-center gap-2 font-bold text-indigo-400">
                  <TrendingUp className="w-4 h-4" />
                  <span>6. Accumulatore di rendimenti netti</span>
                </span>
                <input
                  type="checkbox"
                  checked={enableYieldPot}
                  onChange={e => setEnableYieldPot(e.target.checked)}
                  className="w-4 h-4 accent-indigo-500 cursor-pointer"
                />
              </label>

              {enableYieldPot && (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={yieldPotName}
                      onChange={e => setYieldPotName(e.target.value)}
                      placeholder="Nome accumulatore"
                      className="bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={yieldInitialAmount}
                      onChange={e => setYieldInitialAmount(e.target.value)}
                      placeholder="Saldo residuo ancora in liquidità"
                      className="bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                    />
                  </div>
                  <p className="text-[10px] text-amber-300/90 flex items-start gap-1.5 bg-amber-950/20 border border-amber-500/20 p-2 rounded-xl">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      Inserisci solo gli interessi netti storici ancora presenti sul conto. I rendimenti già spesi o
                      reinvestiti in ETF possono partire da 0,00 senza alterare il guadagno netto storico.
                    </span>
                  </p>
                </div>
              )}
            </div>

            {/* Step 7: Live Preview */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-2xl space-y-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                7. Anteprima copertura al {formatDateString(effectiveDate, lang)}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                <div>
                  <span className="text-[10px] text-slate-500 block font-sans">Saldo effettivo</span>
                  <span className="font-bold text-white">{formatCurrency(summary.actualCashBalance, currency)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block font-sans">Liquidità protetta</span>
                  <span className="font-bold text-emerald-400">{formatCurrency(previewProtected, currency)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block font-sans">Spendibile</span>
                  <span className="font-bold text-sky-400">{formatCurrency(previewSpendable, currency)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block font-sans">Deficit</span>
                  <span className={`font-bold ${previewDeficit > 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                    {formatCurrency(previewDeficit, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Step 8: Confirm */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-slate-300 bg-slate-800 hover:bg-slate-700 font-bold transition cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 rounded-xl text-white bg-emerald-600 hover:bg-emerald-500 font-bold transition cursor-pointer flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSaving ? 'Salvataggio...' : 'Conferma e attiva'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
};

/* ================= 2. CREATE / EDIT POT FORM ================= */
const PotFormModal: React.FC<{
  entity: NonTickerEntity;
  summary: EntityCashAllocationSummary;
  existingPot?: CashPot;
  projects: NonTickerProject[];
  db: DBState;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  onClose: () => void;
  lang: string;
}> = ({ entity, summary, existingPot, projects, db, onSaveDb, onClose, lang }) => {
  const currency = entity.currency || 'EUR';
  const todayStr = new Date().toISOString().substring(0, 10);
  const existingState = existingPot ? summary.pots.find(p => p.pot.id === existingPot.id) : undefined;

  const [type, setType] = useState<CashPotType>(existingPot?.type || 'PROJECT_POT');
  const [name, setName] = useState(existingPot?.name || '');
  const [description, setDescription] = useState(existingPot?.description || '');
  const [color, setColor] = useState(existingPot?.color || POT_COLORS[0]);
  const [effectiveDate, setEffectiveDate] = useState(
    existingPot?.effectiveDate || entity.virtualCashConfig?.effectiveDate || todayStr
  );
  const [thresholdAmount, setThresholdAmount] = useState(
    existingPot?.type === 'FIXED_RESERVE'
      ? String(existingState?.amount ?? existingPot.fixedReserveAmount ?? 0)
      : ''
  );
  const [initialBalance, setInitialBalance] = useState('');
  const [thresholdChangeDate, setThresholdChangeDate] = useState(todayStr);
  const [targetGoalAmount, setTargetGoalAmount] = useState(
    existingPot?.targetGoalAmount ? String(existingPot.targetGoalAmount) : ''
  );
  const [targetDate, setTargetDate] = useState(existingPot?.targetDate || '');
  const [projectId, setProjectId] = useState(existingPot?.projectId || '');
  const [autoLinkProject, setAutoLinkProject] = useState(!!existingPot?.autoRules?.projectId);
  const [autoProjectMode, setAutoProjectMode] = useState<'INFLOW_ONLY' | 'OUTFLOW_ONLY' | 'BOTH'>(
    existingPot?.autoRules?.mode || 'BOTH'
  );
  const [autoIncludeReturns, setAutoIncludeReturns] = useState(
    existingPot?.autoRules?.includeReturns ?? (existingPot?.type === 'YIELD_ACCUMULATOR')
  );
  const [priority, setPriority] = useState(
    existingPot?.priority !== undefined ? String(existingPot.priority) : ''
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const nowIso = new Date().toISOString();

    const parsedPriority = priority.trim() !== '' ? Number(priority) : undefined;
    const parsedGoal = targetGoalAmount.trim() !== '' ? parseFloat(targetGoalAmount.replace(',', '.')) : undefined;
    const parsedThreshold = thresholdAmount.trim() !== '' ? Math.max(0, parseFloat(thresholdAmount.replace(',', '.')) || 0) : 0;
    const parsedInitBal = initialBalance.trim() !== '' ? Math.max(0, parseFloat(initialBalance.replace(',', '.')) || 0) : 0;

    const autoRules =
      type === 'YIELD_ACCUMULATOR'
        ? { includeReturns: autoIncludeReturns }
        : type === 'PROJECT_POT' && projectId && autoLinkProject
        ? { projectId, mode: autoProjectMode }
        : undefined;

    let updatedPots = [...(db.cashPots || [])];
    let updatedEvents = [...(db.cashAllocationEvents || [])];

    if (existingPot) {
      updatedPots = updatedPots.map(p =>
        p.id === existingPot.id
          ? {
              ...p,
              name: name.trim(),
              description: description.trim() || undefined,
              color,
              effectiveDate,
              fixedReserveAmount: type === 'FIXED_RESERVE' ? roundMoney(parsedThreshold) : p.fixedReserveAmount,
              targetGoalAmount: parsedGoal && parsedGoal > 0 ? roundMoney(parsedGoal) : undefined,
              targetDate: targetDate || undefined,
              projectId: projectId || undefined,
              autoRules,
              priority: parsedPriority !== undefined && !isNaN(parsedPriority) ? parsedPriority : undefined
            }
          : p
      );

      // Record TARGET_ADJUSTMENT event with explicit effective date if FIXED_RESERVE threshold changed
      if (type === 'FIXED_RESERVE') {
        const currentAmt = existingState?.amount ?? existingPot.fixedReserveAmount ?? 0;
        if (Math.abs(roundMoney(parsedThreshold) - roundMoney(currentAmt)) > 0.005) {
          updatedEvents.push({
            id: generateCashId('cev'),
            entityId: entity.id,
            date: thresholdChangeDate || todayStr,
            type: 'TARGET_ADJUSTMENT',
            amount: roundMoney(parsedThreshold),
            targetPotId: existingPot.id,
            notes: `Soglia modificata da ${formatCurrency(currentAmt, currency)} a ${formatCurrency(parsedThreshold, currency)}`,
            createdAt: nowIso
          });
        }
      }
    } else {
      const potId = generateCashId('pot');
      const existingEntityPots = (db.cashPots || []).filter(p => p.entityId === entity.id);
      const maxOrder = existingEntityPots.reduce((max, p, idx) => {
        const val =
          p.displayOrder !== undefined && p.displayOrder !== null && !isNaN(Number(p.displayOrder))
            ? Number(p.displayOrder)
            : idx;
        return Math.max(max, val);
      }, -1);
      const newPot: CashPot = {
        id: potId,
        entityId: entity.id,
        name: name.trim(),
        description: description.trim() || undefined,
        type,
        currency,
        color,
        fixedReserveAmount: type === 'FIXED_RESERVE' ? roundMoney(parsedThreshold) : undefined,
        targetGoalAmount: parsedGoal && parsedGoal > 0 ? roundMoney(parsedGoal) : undefined,
        targetDate: targetDate || undefined,
        projectId: projectId || undefined,
        autoRules,
        priority: parsedPriority !== undefined && !isNaN(parsedPriority) ? parsedPriority : undefined,
        displayOrder: maxOrder + 1,
        createdAt: nowIso,
        effectiveDate
      };
      updatedPots.push(newPot);

      if (type === 'FIXED_RESERVE' && parsedThreshold > 0) {
        updatedEvents.push({
          id: generateCashId('cev'),
          entityId: entity.id,
          date: effectiveDate,
          type: 'INITIAL_ALLOCATION',
          amount: roundMoney(parsedThreshold),
          sourcePotId: 'FREE_CASH',
          targetPotId: potId,
          notes: 'Soglia riserva fissa iniziale',
          createdAt: nowIso
        });
      } else if (type !== 'FIXED_RESERVE' && parsedInitBal > 0) {
        updatedEvents.push({
          id: generateCashId('cev'),
          entityId: entity.id,
          date: effectiveDate,
          type: 'INITIAL_ALLOCATION',
          amount: roundMoney(parsedInitBal),
          sourcePotId: 'FREE_CASH',
          targetPotId: potId,
          notes: 'Accantonamento iniziale',
          createdAt: nowIso
        });
      }
    }

    await onSaveDb({
      ...db,
      cashPots: updatedPots,
      cashAllocationEvents: updatedEvents
    });
    onClose();
  };

  return (
    <ModalPortal isOpen>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-lg w-full max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-extrabold text-base text-white flex items-center gap-2">
              <PiggyBank className="w-5 h-5 text-emerald-400" />
              <span>{existingPot ? 'Modifica salvadanaio' : 'Nuovo salvadanaio virtuale'}</span>
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            {/* Type selector (locked on edit) */}
            {!existingPot && (
              <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
                {(['FIXED_RESERVE', 'PROJECT_POT', 'YIELD_ACCUMULATOR'] as CashPotType[]).map(pt => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => {
                      setType(pt);
                      if (pt === 'YIELD_ACCUMULATOR') setAutoIncludeReturns(true);
                    }}
                    className={`py-2 px-1.5 rounded-xl font-bold text-[11px] flex flex-col items-center gap-1 transition cursor-pointer ${
                      type === pt
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {getPotTypeIcon(pt, 'w-3.5 h-3.5')}
                    <span className="text-center leading-tight">
                      {pt === 'FIXED_RESERVE' ? 'Riserva fissa' : pt === 'PROJECT_POT' ? 'Progetto' : 'Rendimenti'}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-slate-400 font-semibold">Nome *</label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="es. Fondo emergenza, Viaggio, Interessi"
                className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-slate-400 font-semibold">Descrizione (opzionale)</label>
              <input
                type="text"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Finalità o note operative"
                className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
              />
            </div>

            {/* Type-specific fields */}
            {type === 'FIXED_RESERVE' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-950/60 border border-slate-800 p-3 rounded-2xl">
                <div className="space-y-1">
                  <label className="text-emerald-400 font-semibold">Soglia minima ({currency}) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={thresholdAmount}
                    onChange={e => setThresholdAmount(e.target.value)}
                    placeholder="3000.00"
                    className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-400 font-semibold">
                    {existingPot ? 'Decorrenza nuova soglia' : 'Data decorrenza'}
                  </label>
                  <input
                    type="date"
                    value={existingPot ? thresholdChangeDate : effectiveDate}
                    onChange={e =>
                      existingPot ? setThresholdChangeDate(e.target.value) : setEffectiveDate(e.target.value)
                    }
                    className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 bg-slate-950/60 border border-slate-800 p-3 rounded-2xl">
                {!existingPot && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-slate-300 font-semibold">Saldo iniziale ({currency})</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={initialBalance}
                        onChange={e => setInitialBalance(e.target.value)}
                        placeholder="0.00"
                        className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-semibold">Data decorrenza</label>
                      <input
                        type="date"
                        value={effectiveDate}
                        onChange={e => setEffectiveDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                  </div>
                )}

                {type === 'PROJECT_POT' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Obiettivo economico (opz.)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={targetGoalAmount}
                        onChange={e => setTargetGoalAmount(e.target.value)}
                        placeholder="Non riduce la liquidità libera"
                        className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-400 font-semibold">Data obiettivo (opz.)</label>
                      <input
                        type="date"
                        value={targetDate}
                        onChange={e => setTargetDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                      />
                    </div>
                  </div>
                )}

                {type === 'YIELD_ACCUMULATOR' && (
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                    <input
                      type="checkbox"
                      checked={autoIncludeReturns}
                      onChange={e => setAutoIncludeReturns(e.target.checked)}
                      className="w-4 h-4 accent-indigo-500"
                    />
                    <span>Alimenta automaticamente dai rendimenti netti accreditati sul conto</span>
                  </label>
                )}
              </div>
            )}

            {/* Project Link & Auto-routing */}
            {type !== 'YIELD_ACCUMULATOR' && (
              <div className="space-y-2">
                <label className="text-slate-400 font-semibold block">Progetto associato (opzionale)</label>
                <select
                  value={projectId}
                  onChange={e => setProjectId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white cursor-pointer"
                >
                  <option value="">Nessun progetto collegato</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.isArchived ? '(Archiviato)' : ''}
                    </option>
                  ))}
                </select>
                {type === 'PROJECT_POT' && projectId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/50 border border-slate-800/80 p-2.5 rounded-xl">
                    <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoLinkProject}
                        onChange={e => setAutoLinkProject(e.target.checked)}
                        className="w-3.5 h-3.5 accent-emerald-500"
                      />
                      <span>Instradamento automatico movimenti del progetto</span>
                    </label>
                    {autoLinkProject && (
                      <select
                        value={autoProjectMode}
                        onChange={e => setAutoProjectMode(e.target.value as any)}
                        className="bg-slate-900 border border-slate-700 px-2 py-1 rounded-lg text-[11px] text-white"
                      >
                        <option value="BOTH">Entrate e Uscite</option>
                        <option value="INFLOW_ONLY">Solo Entrate</option>
                        <option value="OUTFLOW_ONLY">Solo Uscite</option>
                      </select>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Color & Priority */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold block">Colore</label>
                <div className="flex items-center gap-1.5">
                  {POT_COLORS.map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`w-6 h-6 rounded-full transition cursor-pointer ${
                        color === c ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold block">Priorità copertura (opz.)</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={priority}
                  onChange={e => setPriority(e.target.value)}
                  placeholder="es. 1 = priorità massima"
                  className="w-full bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl text-white font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
              >
                {existingPot ? 'Salva modifiche' : 'Crea salvadanaio'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
};

/* ================= 3. REALLOCATE MODAL ================= */
const ReallocateModal: React.FC<{
  entity: NonTickerEntity;
  summary: EntityCashAllocationSummary;
  defaultSource?: string;
  defaultTarget?: string;
  db: DBState;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  onClose: () => void;
  lang: string;
}> = ({ entity, summary, defaultSource, defaultTarget, db, onSaveDb, onClose, lang }) => {
  const currency = entity.currency || 'EUR';
  const todayStr = new Date().toISOString().substring(0, 10);

  const [sourceId, setSourceId] = useState<string>(defaultSource || 'FREE_CASH');
  const [targetId, setTargetId] = useState<string>(
    defaultTarget || summary.pots[0]?.pot.id || 'FREE_CASH'
  );
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayStr);
  const [notes, setNotes] = useState('');

  const parsedAmount = parseFloat(amount.replace(',', '.')) || 0;
  const validation = useMemo(
    () =>
      parsedAmount > 0
        ? validateReallocation({
            sourcePotId: sourceId,
            targetPotId: targetId,
            amount: parsedAmount,
            summary
          })
        : null,
    [sourceId, targetId, parsedAmount, summary]
  );

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation || !validation.valid) return;

    const nowIso = new Date().toISOString();
    const newEvent: CashAllocationEvent = {
      id: generateCashId('cev'),
      entityId: entity.id,
      date,
      type: 'REALLOCATE',
      amount: roundMoney(parsedAmount),
      sourcePotId: sourceId,
      targetPotId: targetId,
      notes: notes.trim() || undefined,
      createdAt: nowIso
    };

    // Keep fixedReserveAmount synced as convenience cache for UI display only
    const updatedPots = (db.cashPots || []).map(p => {
      if (p.id === targetId && p.type === 'FIXED_RESERVE') {
        const cur = summary.pots.find(ps => ps.pot.id === p.id)?.amount || 0;
        return { ...p, fixedReserveAmount: roundMoney(cur + parsedAmount) };
      }
      if (p.id === sourceId && p.type === 'FIXED_RESERVE') {
        const cur = summary.pots.find(ps => ps.pot.id === p.id)?.amount || 0;
        return { ...p, fixedReserveAmount: roundMoney(Math.max(0, cur - parsedAmount)) };
      }
      return p;
    });

    await onSaveDb({
      ...db,
      cashPots: updatedPots,
      cashAllocationEvents: [...(db.cashAllocationEvents || []), newEvent]
    });
    onClose();
  };

  return (
    <ModalPortal isOpen>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-md w-full space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-extrabold text-base text-white flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-sky-400" />
              <span>Rialloca liquidità virtuale</span>
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-[11px] text-slate-400">
            Operazione atomica esclusivamente interna: il saldo reale del conto (
            <strong className="text-white font-mono">{formatCurrency(summary.actualCashBalance, currency)}</strong>
            ) resta invariato.
          </p>

          <form onSubmit={handleConfirm} className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="text-slate-400 font-semibold">Da comparto sorgente</label>
              <select
                value={sourceId}
                onChange={e => setSourceId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
              >
                <option value="FREE_CASH">
                  Liquidità libera (spendibile: {formatCurrency(summary.spendableCash, currency)})
                </option>
                {summary.pots.map(ps => (
                  <option key={ps.pot.id} value={ps.pot.id}>
                    {ps.pot.name} ({getPotTypeLabel(ps.pot.type)} — {formatCurrency(ps.amount, currency)})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-slate-400 font-semibold">Verso comparto destinazione</label>
              <select
                value={targetId}
                onChange={e => setTargetId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
              >
                <option value="FREE_CASH">Liquidità libera</option>
                {summary.pots.map(ps => (
                  <option key={ps.pot.id} value={ps.pot.id}>
                    {ps.pot.name} ({getPotTypeLabel(ps.pot.type)} — {formatCurrency(ps.amount, currency)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">Importo ({currency}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">Data</label>
                <input
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-slate-400 font-semibold">Note (opzionale)</label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="es. Interessi destinati al fondo emergenza"
                className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-white"
              />
            </div>

            {validation && !validation.valid && (
              <div className="p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{validation.error}</span>
              </div>
            )}

            {validation && validation.valid && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] space-y-1 font-mono ${
                  validation.willCreateDeficit
                    ? 'bg-amber-950/30 border-amber-500/40 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300'
                }`}
              >
                <div className="flex justify-between">
                  <span className="font-sans">Liquidità libera risultante:</span>
                  <span className={validation.resultingFreeCashRaw >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {formatCurrency(validation.resultingFreeCashRaw, currency)}
                  </span>
                </div>
                {validation.willCreateDeficit && (
                  <p className="font-sans text-amber-300 flex items-center gap-1 pt-0.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Questa riallocazione genererà un deficit di copertura pari a{' '}
                      {formatCurrency(validation.resultingDeficit, currency)}.
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={!validation || !validation.valid}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold cursor-pointer"
              >
                Conferma riallocazione
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
};

/* ================= 4. ALLOCATION EVENTS HISTORY ================= */
const getOriginBadge = (origin: AllocationHistoryOrigin): { label: string; className: string } => {
  switch (origin) {
    case 'AUTO_YIELD':
      return {
        label: 'Auto rendimenti',
        className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
      };
    case 'AUTO_PROJECT':
      return {
        label: 'Auto progetto',
        className: 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      };
    case 'MANUAL':
      return {
        label: 'Ripartizione movimento',
        className: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      };
    default:
      return {
        label: 'Evento manuale',
        className: 'bg-violet-500/15 text-violet-300 border-violet-500/30'
      };
  }
};

const HistoryModal: React.FC<{
  entity: NonTickerEntity;
  pots: CashPot[];
  events: CashAllocationEvent[];
  movements: NonTickerMovement[];
  movementTypeConfigs: NonTickerMovementTypeConfig[];
  summary: EntityCashAllocationSummary;
  initialFilterPotId?: string;
  db: DBState;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  onClose: () => void;
  lang: string;
}> = ({
  entity,
  pots,
  events,
  movements,
  movementTypeConfigs,
  summary,
  initialFilterPotId,
  db,
  onSaveDb,
  onClose,
  lang
}) => {
  const currency = entity.currency || 'EUR';
  const [filterPotId, setFilterPotId] = useState<string>(initialFilterPotId || 'ALL');
  const [originFilter, setOriginFilter] = useState<AllocationHistoryOriginFilter>('ALL');

  const getPotName = (id?: string) => {
    if (!id) return '—';
    if (id === 'FREE_CASH') return 'Liquidità libera';
    const found = pots.find(p => p.id === id);
    if (!found) return 'Salvadanaio rimosso';
    return found.isArchived ? `${found.name} (archiviato)` : found.name;
  };

  const getMovementTypeLabel = (type?: NonTickerMovement['type']) => {
    if (!type) return 'Movimento';
    if (type === 'RETURN') return 'Rendimento netto';
    if (type === 'VALUATION') return 'Rilevazione saldo';
    return movementTypeConfigs.find(c => c.id === type)?.name || type;
  };

  const filtered = useMemo(
    () =>
      buildEntityAllocationHistoryEntries({
        entityId: entity.id,
        events,
        movements,
        summary,
        filterPotId,
        originFilter
      }),
    [entity.id, events, movements, summary, filterPotId, originFilter]
  );

  const eventCount = useMemo(
    () => filtered.filter(e => !e.isDerivedFromMovement).length,
    [filtered]
  );
  const movementCount = filtered.length - eventCount;

  const handleDeleteEvent = async (eventId: string) => {
    await onSaveDb({
      ...db,
      cashAllocationEvents: (db.cashAllocationEvents || []).filter(e => e.id !== eventId)
    });
  };

  return (
    <ModalPortal isOpen>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-4xl w-full max-h-[calc(100vh-2rem)] flex flex-col space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-violet-400" />
              <div>
                <h3 className="font-extrabold text-base text-white">Storico allocazioni virtuali</h3>
                <p className="text-[11px] text-slate-400">
                  {entity.name} — {filtered.length} variazioni ({eventCount} eventi · {movementCount} da movimenti)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-semibold">Salvadanaio:</span>
              <select
                value={filterPotId}
                onChange={e => setFilterPotId(e.target.value)}
                className="bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl text-white"
              >
                <option value="ALL">Tutti i comparti</option>
                <option value="FREE_CASH">Liquidità libera</option>
                {pots.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.isArchived ? ' (archiviato)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-semibold">Origine:</span>
              <select
                value={originFilter}
                onChange={e => setOriginFilter(e.target.value as AllocationHistoryOriginFilter)}
                className="bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl text-white"
              >
                <option value="ALL">Tutte le origini</option>
                <option value="EVENTS">Solo eventi salvadanaio</option>
                <option value="MOVEMENTS">Solo da movimenti</option>
              </select>
            </div>

            {filterPotId !== 'ALL' && (
              <button
                type="button"
                onClick={() => setFilterPotId('ALL')}
                className="ml-auto px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
              >
                Mostra tutti i comparti
              </button>
            )}
          </div>

          {filterPotId !== 'ALL' && (
            <div className="px-3 py-2 rounded-xl bg-indigo-950/30 border border-indigo-500/30 text-[11px] text-indigo-200 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 shrink-0 text-indigo-400" />
              <span>
                Vista filtrata sul comparto <strong>{getPotName(filterPotId)}</strong>: gli eventi relativi ad altri salvadanai sono nascosti.
              </span>
            </div>
          )}

          <div className="overflow-auto custom-scrollbar border border-slate-800 rounded-2xl flex-1">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nessuna variazione di allocazione trovata con i filtri selezionati.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-950 text-[10px] uppercase font-mono text-slate-400 sticky top-0 z-10">
                  <tr className="border-b border-slate-800">
                    <th className="py-2 px-3">Data</th>
                    <th className="py-2 px-3">Tipo / Origine</th>
                    <th className="py-2 px-3">Da → A</th>
                    <th className="py-2 px-3 text-right">Importo</th>
                    <th className="py-2 px-3">Note</th>
                    <th className="py-2 px-3 text-right">Azioni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {filtered.map(entry => {
                    const badge = getOriginBadge(entry.origin);
                    const primaryLabel = entry.isDerivedFromMovement
                      ? getMovementTypeLabel(entry.movementType)
                      : entry.eventType
                      ? getEventTypeLabel(entry.eventType)
                      : 'Evento';

                    let flowText = '—';
                    if (entry.eventType === 'TARGET_ADJUSTMENT') {
                      flowText = getPotName(entry.targetPotId);
                    } else if (entry.isDerivedFromMovement) {
                      if (entry.direction === 'IN') {
                        const srcLabel = entry.origin === 'AUTO_YIELD' ? 'Rendimento netto' : 'Movimento in entrata';
                        flowText = `${srcLabel} → ${getPotName(entry.targetPotId)}`;
                      } else {
                        flowText = `${getPotName(entry.sourcePotId)} → Movimento in uscita`;
                      }
                    } else {
                      flowText = `${getPotName(entry.sourcePotId)} → ${getPotName(entry.targetPotId)}`;
                    }

                    let amountDisplay = formatCurrency(entry.amount, currency);
                    let amountClass = 'text-sky-300';
                    if (entry.direction === 'TARGET') {
                      amountDisplay = `Soglia: ${formatCurrency(entry.amount, currency)}`;
                      amountClass = 'text-violet-300';
                    } else if (entry.signedDelta > 0) {
                      amountDisplay = `+${formatCurrency(entry.signedDelta, currency)}`;
                      amountClass = 'text-emerald-400';
                    } else if (entry.signedDelta < 0) {
                      amountDisplay = formatCurrency(entry.signedDelta, currency);
                      amountClass = 'text-rose-400';
                    }

                    return (
                      <tr key={entry.id} className="hover:bg-slate-800/30">
                        <td className="py-2 px-3 font-mono whitespace-nowrap text-slate-300">
                          {formatDateString(entry.date, lang)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-200">
                              {primaryLabel}
                            </span>
                            <span className={`px-1.5 py-0.2 rounded border text-[9px] font-semibold ${badge.className}`}>
                              {badge.label}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                          {flowText}
                        </td>
                        <td className={`py-2 px-3 text-right font-mono font-bold whitespace-nowrap ${amountClass}`}>
                          {amountDisplay}
                        </td>
                        <td className="py-2 px-3 text-slate-400 max-w-[200px] truncate" title={entry.notes}>
                          {entry.notes || '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {entry.deletable && entry.eventId ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteEvent(entry.eventId!)}
                              className="p-1 text-slate-500 hover:text-rose-400 rounded hover:bg-rose-950/30 cursor-pointer"
                              title="Rimuovi evento"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span
                              className="text-[10px] text-slate-500 italic"
                              title="Variazione calcolata dinamicamente dal registro movimenti: modifica o rimuovi il movimento originale per aggiornarla."
                            >
                              Da movimento
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0 text-slate-500" />
            <span>
              Le righe etichettate come Auto rendimenti, Auto progetto e Ripartizione movimento derivano dinamicamente dai movimenti reali del conto.
            </span>
          </p>
        </div>
      </div>
    </ModalPortal>
  );
};

/* ================= 5. MANAGE POTS MODAL ================= */
const ManagePotsModal: React.FC<{
  entity: NonTickerEntity;
  summary: EntityCashAllocationSummary;
  allEntityPots: CashPot[];
  projects: NonTickerProject[];
  db: DBState;
  onSaveDb: (updatedDb: DBState) => Promise<void>;
  onClose: () => void;
  lang: string;
}> = ({ entity, summary, allEntityPots, projects, db, onSaveDb, onClose, lang }) => {
  const currency = entity.currency || 'EUR';
  const [effectiveDate, setEffectiveDate] = useState(
    entity.virtualCashConfig?.effectiveDate || new Date().toISOString().substring(0, 10)
  );

  const handleToggleEnabled = async () => {
    const nextEnabled = !entity.virtualCashConfig?.enabled;
    const updatedEntities = (db.nonTickerEntities || []).map(ent =>
      ent.id === entity.id
        ? {
            ...ent,
            virtualCashConfig: {
              ...(ent.virtualCashConfig || { effectiveDate }),
              enabled: nextEnabled,
              effectiveDate: ent.virtualCashConfig?.effectiveDate || effectiveDate
            }
          }
        : ent
    );
    await onSaveDb({ ...db, nonTickerEntities: updatedEntities });
  };

  const handleUpdateEffectiveDate = async (val: string) => {
    setEffectiveDate(val);
    const updatedEntities = (db.nonTickerEntities || []).map(ent =>
      ent.id === entity.id && ent.virtualCashConfig
        ? { ...ent, virtualCashConfig: { ...ent.virtualCashConfig, effectiveDate: val } }
        : ent
    );
    await onSaveDb({ ...db, nonTickerEntities: updatedEntities });
  };

  const handleArchiveToggle = async (potId: string, isArchived: boolean) => {
    const updatedPots = (db.cashPots || []).map(p =>
      p.id === potId ? { ...p, isArchived } : p
    );
    await onSaveDb({ ...db, cashPots: updatedPots });
  };

  const handleDeletePot = async (potId: string) => {
    const updatedPots = (db.cashPots || []).filter(p => p.id !== potId);
    const updatedEvents = (db.cashAllocationEvents || []).filter(
      e => e.sourcePotId !== potId && e.targetPotId !== potId
    );
    await onSaveDb({
      ...db,
      cashPots: updatedPots,
      cashAllocationEvents: updatedEvents
    });
  };

  const handleMovePot = async (potId: string, direction: -1 | 1) => {
    const currentOrderIds = allEntityPots.map(p => p.id);
    const idx = currentOrderIds.indexOf(potId);
    const targetIdx = idx + direction;
    if (idx === -1 || targetIdx < 0 || targetIdx >= currentOrderIds.length) return;
    const nextIds = [...currentOrderIds];
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);
    const updatedPots = reorderEntityCashPots(db.cashPots || [], entity.id, nextIds);
    await onSaveDb({
      ...db,
      cashPots: updatedPots
    });
  };

  return (
    <ModalPortal isOpen>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fade-in"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        onClick={e => e.target === e.currentTarget && onClose()}
      >
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-w-xl w-full max-h-[calc(100vh-2rem)] overflow-y-auto custom-scrollbar space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-emerald-400" />
              <div>
                <h3 className="font-extrabold text-base text-white">Gestione salvadanai — {entity.name}</h3>
                <p className="text-[11px] text-slate-400">
                  Attivazione, decorrenza e stato di archiviazione dei comparti virtuali.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="font-bold text-white block">Stato Salvadanai virtuali</span>
              <span className="text-[11px] text-slate-400">
                {entity.virtualCashConfig?.enabled ? 'Attivo su questa entità' : 'Disabilitato (nessun effetto)'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleEnabled}
              className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition ${
                entity.virtualCashConfig?.enabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {entity.virtualCashConfig?.enabled ? 'Attivo — Disattiva' : 'Attiva ora'}
            </button>
          </div>

          {entity.virtualCashConfig?.enabled && (
            <div className="space-y-1 text-xs">
              <label className="text-slate-400 font-semibold">Data di decorrenza entità</label>
              <input
                type="date"
                value={effectiveDate}
                onChange={e => handleUpdateEffectiveDate(e.target.value)}
                className="w-full sm:w-52 bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl text-white font-mono"
              />
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase font-bold text-slate-400">
                Comparti configurati ({allEntityPots.length})
              </span>
              {allEntityPots.length > 1 && (
                <span className="text-[10px] text-slate-500">
                  Usa le frecce per riordinare la visualizzazione
                </span>
              )}
            </div>
            {allEntityPots.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-950/50 border border-slate-800 rounded-2xl">
                Nessun salvadanaio configurato per questa entità.
              </div>
            ) : (
              allEntityPots.map((pot, idx) => {
                const st = summary.pots.find(p => p.pot.id === pot.id);
                const proj = pot.projectId ? projects.find(p => p.id === pot.projectId) : undefined;
                return (
                  <div
                    key={pot.id}
                    className={`p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
                      pot.isArchived
                        ? 'bg-slate-950/30 border-slate-800/60 opacity-65'
                        : 'bg-slate-950 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: pot.color }}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate flex items-center gap-1.5">
                          <span>{pot.name}</span>
                          {pot.isArchived && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400">
                              Archiviato
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-2">
                          <span>{getPotTypeLabel(pot.type)}</span>
                          {proj && <span>• {proj.name}</span>}
                          {st && (
                            <span className="font-mono text-emerald-400 font-bold">
                              {formatCurrency(st.amount, currency)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {allEntityPots.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleMovePot(pot.id, -1)}
                            disabled={idx === 0}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            title="Sposta prima"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMovePot(pot.id, 1)}
                            disabled={idx === allEntityPots.length - 1}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                            title="Sposta dopo"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleArchiveToggle(pot.id, !pot.isArchived)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 cursor-pointer"
                        title={pot.isArchived ? 'Ripristina' : 'Archivia'}
                      >
                        {pot.isArchived ? (
                          <ArchiveRestore className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePot(pot.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer"
                        title="Elimina salvadanaio"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer"
            >
              Chiudi
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
