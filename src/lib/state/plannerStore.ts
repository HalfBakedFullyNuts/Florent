/**
 * Centralized Zustand store for the Florent planner UI and session state.
 * Extracted from src/app/page.tsx so state transitions, undo history, modal state,
 * and BuildPlan / simulateWorld hydration are testable and decoupled from rendering.
 */

import { create } from 'zustand';
import {
  createInitialGameState,
  type ExpansionMethod,
  type GameState,
} from '../game/gameState';
import {
  CommandHistory,
  type CommandHistoryCheckpoint,
  type GameSnapshot,
  type ReplayDrop,
  type ShareMetadata,
  replayCommands,
} from '../game/urlState';
import { UndoStack } from '../game/undoStack';
import { materializeBuildPlan } from '../plan/materialize';
import type { LaneId, PlanetState } from '../sim/engine/types';
import type { LaneEntry, LaneView } from '../game/selectors';
import type { DependentQueueItem } from '../game/validation';
import type { PlanProblem } from '../game/planDiagnostics';
import type { PlanCheckAction } from '../../components/PlanCheckDialog';
import type { MultiPlanetExportData } from '../export/formatters';
import type { SharedViewImageInput } from '../export/sharedViewImage';
import type { WorkbenchTab } from '../constants/lanes';
import type { TransportShipId } from '../constants/transport';

export const EXTENDED_VIEW_STORAGE_KEY = 'ic_extended_view_t400';
export const WAIT_CODE_STAGE_STORAGE_KEY = 'ic_wait_code_stage_t400';
export const WAIT_CODE_COUNTS_STORAGE_KEY = 'ic_wait_code_counts';
export const SHARE_AUTHOR_STORAGE_KEY = 'florent_share_author';

export interface UndoSnapshot {
  planetId: string;
  planStart: PlanetState | null;
  research: GameState['globalResearch'];
  history: CommandHistoryCheckpoint;
  viewTurn: number;
}

export interface CascadeWarning {
  entryId: string;
  laneId: string;
  reason: string;
}

export type PendingConfirm =
  | { kind: 'reset' }
  | { kind: 'clear'; laneId: LaneId };

export interface PendingCancellation {
  laneId: LaneId;
  entry: LaneEntry;
  brokenDependencies: DependentQueueItem[];
}

export interface PendingPlanCheck {
  title: string;
  description?: string;
  problems: PlanProblem[];
  actions: PlanCheckAction[];
  onCancel: () => void;
}

export interface ExportSnapshotState {
  buildingLane: LaneView;
  shipLane: LaneView;
  colonistLane: LaneView;
  researchLane: LaneView;
  currentTurn: number;
  multiPlanetData: MultiPlanetExportData;
  viewImage?: SharedViewImageInput;
}

export interface PlannerStoreState {
  gameState: GameState;
  commandHistory: CommandHistory;
  undoStack: UndoStack<UndoSnapshot>;
  undoLabel: string | null;

  viewTurn: number;
  activeTab: WorkbenchTab;
  mobileView: 'build' | 'queue';
  isAutoJumpEnabled: boolean;

  isReplaying: boolean;
  activeShareMetadata: ShareMetadata | null;
  isSharedBuildPreviewOpen: boolean;
  shareListName: string;
  shareAuthor: string;
  replayNotice: string | null;

  showAddPlanetModal: boolean;
  expansionMethod: ExpansionMethod;
  transportShipId: TransportShipId | null;
  planetModalTurn: number;
  editingPlanetId: string | null;
  planetActionsId: string | null;
  showExportModal: boolean;
  exportSnapshot: ExportSnapshotState | null;
  showSavesModal: boolean;
  showBuildOverview: boolean;

  waitCodeStage: 0 | 1 | 2;
  showWaitCodeModal: boolean;
  extendedViewUnlocked: boolean;
  waitCodeCounts: { awoo: number; aroo: number };

  error: string | null;
  toast: string | null;
  pendingConfirm: PendingConfirm | null;
  pendingCancellation: PendingCancellation | null;
  planCheck: PendingPlanCheck | null;
  cascadeWarnings: CascadeWarning[];

  // Actions
  resetStore: () => void;
  setGameState: (updater: GameState | ((prev: GameState) => GameState)) => void;
  setViewTurn: (turn: number) => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setMobileView: (view: 'build' | 'queue') => void;
  setIsAutoJumpEnabled: (enabled: boolean) => void;

  setIsReplaying: (replaying: boolean) => void;
  setActiveShareMetadata: (meta: ShareMetadata | null) => void;
  setSharedBuildPreviewOpen: (open: boolean) => void;
  setShareListName: (name: string) => void;
  setShareAuthor: (author: string) => void;
  setReplayNotice: (notice: string | null) => void;

  setShowAddPlanetModal: (open: boolean) => void;
  setExpansionMethod: (method: ExpansionMethod) => void;
  setTransportShipId: (shipId: TransportShipId | null) => void;
  setPlanetModalTurn: (turn: number) => void;
  setEditingPlanetId: (id: string | null) => void;
  setPlanetActionsId: (id: string | null) => void;
  setShowExportModal: (open: boolean) => void;
  setExportSnapshot: (snap: ExportSnapshotState | null) => void;
  setShowSavesModal: (open: boolean) => void;
  setShowBuildOverview: (open: boolean) => void;

  setWaitCodeStage: (stage: 0 | 1 | 2) => void;
  setShowWaitCodeModal: (open: boolean) => void;
  setExtendedViewUnlocked: (unlocked: boolean) => void;
  recordWaitCodeAttempt: (waitTurns: number) => void;
  chooseWaitCodeSignal: (choice: 'awoo' | 'aroo') => void;
  hydrateClientPreferences: () => void;

  setError: (error: string | null) => void;
  setToast: (toast: string | null) => void;
  showTimedToast: (message: string) => void;
  setPendingConfirm: (confirm: PendingConfirm | null) => void;
  setPendingCancellation: (cancel: PendingCancellation | null) => void;
  setPlanCheck: (check: PendingPlanCheck | null) => void;
  setCascadeWarnings: (warnings: CascadeWarning[]) => void;

  pushUndo: (snapshot: UndoSnapshot, label: string) => void;
  popUndo: () => { snapshot: UndoSnapshot; label: string } | null;
  discardLastUndo: () => void;
  clearUndo: () => void;

  /**
   * Reconstructs GameState from a decoded snapshot:
   * - p5 BuildPlan snapshots materialize directly via unified simulateWorld()
   * - Legacy v1/v2/b3/q4 snapshots decode read-only via replayCommands()
   */
  reconstructFromSnapshot: (
    snapshot: GameSnapshot,
    onDrop?: (drop: ReplayDrop) => void,
  ) => GameState;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function createInitialStoreValues() {
  return {
    gameState: createInitialGameState(),
    commandHistory: new CommandHistory(),
    undoStack: new UndoStack<UndoSnapshot>(),
    undoLabel: null as string | null,

    viewTurn: 1,
    activeTab: 'building' as WorkbenchTab,
    mobileView: 'build' as 'build' | 'queue',
    isAutoJumpEnabled: true,

    isReplaying: false,
    activeShareMetadata: null as ShareMetadata | null,
    isSharedBuildPreviewOpen: false,
    shareListName: '',
    shareAuthor: '',
    replayNotice: null as string | null,

    showAddPlanetModal: false,
    expansionMethod: 'outpost' as ExpansionMethod,
    transportShipId: null as TransportShipId | null,
    planetModalTurn: 1,
    editingPlanetId: null as string | null,
    planetActionsId: null as string | null,
    showExportModal: false,
    exportSnapshot: null as ExportSnapshotState | null,
    showSavesModal: false,
    showBuildOverview: false,

    waitCodeStage: 0 as 0 | 1 | 2,
    showWaitCodeModal: false,
    extendedViewUnlocked: false,
    waitCodeCounts: { awoo: 0, aroo: 0 },

    error: null as string | null,
    toast: null as string | null,
    pendingConfirm: null as PendingConfirm | null,
    pendingCancellation: null as PendingCancellation | null,
    planCheck: null as PendingPlanCheck | null,
    cascadeWarnings: [] as CascadeWarning[],
  };
}

export const usePlannerStore = create<PlannerStoreState>((set, get) => ({
  ...createInitialStoreValues(),

  resetStore: () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    set(createInitialStoreValues());
  },

  setGameState: (updater) =>
    set((state) => ({
      gameState: typeof updater === 'function' ? updater(state.gameState) : updater,
    })),

  setViewTurn: (viewTurn) => set({ viewTurn }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setMobileView: (mobileView) => set({ mobileView }),
  setIsAutoJumpEnabled: (isAutoJumpEnabled) => set({ isAutoJumpEnabled }),

  setIsReplaying: (isReplaying) => set({ isReplaying }),
  setActiveShareMetadata: (activeShareMetadata) => set({ activeShareMetadata }),
  setSharedBuildPreviewOpen: (isSharedBuildPreviewOpen) => set({ isSharedBuildPreviewOpen }),
  setShareListName: (shareListName) => set({ shareListName }),
  setShareAuthor: (shareAuthor) => set({ shareAuthor }),
  setReplayNotice: (replayNotice) => set({ replayNotice }),

  setShowAddPlanetModal: (showAddPlanetModal) => set({ showAddPlanetModal }),
  setExpansionMethod: (expansionMethod) => set({ expansionMethod }),
  setTransportShipId: (transportShipId) => set({ transportShipId }),
  setPlanetModalTurn: (planetModalTurn) => set({ planetModalTurn }),
  setEditingPlanetId: (editingPlanetId) => set({ editingPlanetId }),
  setPlanetActionsId: (planetActionsId) => set({ planetActionsId }),
  setShowExportModal: (showExportModal) => set({ showExportModal }),
  setExportSnapshot: (exportSnapshot) => set({ exportSnapshot }),
  setShowSavesModal: (showSavesModal) => set({ showSavesModal }),
  setShowBuildOverview: (showBuildOverview) => set({ showBuildOverview }),

  setWaitCodeStage: (waitCodeStage) => set({ waitCodeStage }),
  setShowWaitCodeModal: (showWaitCodeModal) => set({ showWaitCodeModal }),
  setExtendedViewUnlocked: (extendedViewUnlocked) => set({ extendedViewUnlocked }),

  recordWaitCodeAttempt: (waitTurns) =>
    set((state) => {
      if (waitTurns === 99) return { waitCodeStage: 1 };
      if (waitTurns === 67 && state.waitCodeStage === 1) return { waitCodeStage: 2 };
      return { waitCodeStage: 0 };
    }),

  chooseWaitCodeSignal: (choice) =>
    set((state) => ({
      waitCodeCounts: {
        ...state.waitCodeCounts,
        [choice]: state.waitCodeCounts[choice] + 1,
      },
      extendedViewUnlocked: true,
    })),

  hydrateClientPreferences: () => {
    if (typeof window === 'undefined') return;
    try {
      const current = get();
      const author = window.localStorage.getItem(SHARE_AUTHOR_STORAGE_KEY) ?? '';
      const storedStage = window.localStorage.getItem(WAIT_CODE_STAGE_STORAGE_KEY);
      const parsedStage = storedStage ? parseInt(storedStage, 10) : 0;
      const waitCodeStage: 0 | 1 | 2 = parsedStage === 1 || parsedStage === 2 ? parsedStage : 0;
      const extendedViewUnlocked = window.localStorage.getItem(EXTENDED_VIEW_STORAGE_KEY) === 'true';

      let awoo = 0;
      let aroo = 0;
      const storedCounts = window.localStorage.getItem(WAIT_CODE_COUNTS_STORAGE_KEY);
      if (storedCounts) {
        const parsed = JSON.parse(storedCounts) as Partial<{ awoo: number; aroo: number }>;
        awoo = typeof parsed.awoo === 'number' ? parsed.awoo : 0;
        aroo = typeof parsed.aroo === 'number' ? parsed.aroo : 0;
      }
      if (
        author === current.shareAuthor &&
        waitCodeStage === current.waitCodeStage &&
        extendedViewUnlocked === current.extendedViewUnlocked &&
        awoo === current.waitCodeCounts.awoo &&
        aroo === current.waitCodeCounts.aroo
      ) {
        return;
      }
      set({ shareAuthor: author, waitCodeStage, extendedViewUnlocked, waitCodeCounts: { awoo, aroo } });
    } catch {
      /* ignore storage errors */
    }
  },

  setError: (error) => set({ error }),
  setToast: (toast) => set({ toast }),
  showTimedToast: (message) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: message });
    toastTimer = setTimeout(() => {
      toastTimer = null;
      set({ toast: null });
    }, 3000);
  },

  setPendingConfirm: (pendingConfirm) => set({ pendingConfirm }),
  setPendingCancellation: (pendingCancellation) => set({ pendingCancellation }),
  setPlanCheck: (planCheck) => set({ planCheck }),
  setCascadeWarnings: (cascadeWarnings) => set({ cascadeWarnings }),

  pushUndo: (snapshot, label) => {
    const stack = get().undoStack;
    stack.push(snapshot, label);
    set({ undoLabel: stack.peekLabel });
  },

  popUndo: () => {
    const stack = get().undoStack;
    const entry = stack.pop();
    set({ undoLabel: stack.peekLabel });
    return entry ?? null;
  },

  discardLastUndo: () => {
    const stack = get().undoStack;
    stack.discardLast();
    set({ undoLabel: stack.peekLabel });
  },

  clearUndo: () => {
    const stack = get().undoStack;
    stack.clear();
    set({ undoLabel: stack.peekLabel });
  },

  reconstructFromSnapshot: (snapshot, onDrop) => {
    if (snapshot.plan) {
      return materializeBuildPlan(snapshot.plan).gameState;
    }
    return replayCommands(createInitialGameState(), snapshot.cmds, onDrop);
  },
}));
