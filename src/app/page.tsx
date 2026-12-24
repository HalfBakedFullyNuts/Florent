"use client";

import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { GameController } from "../lib/game/commands";
import {
  createInitialGameState,
  addPlanet,
  addTransfer,
  updatePlanetConfig,
  removePlanet,
  removeTransfer,
  canRemovePlanet,
  resetToHomeworld,
  switchPlanet,
  planPlanetExpansion,
  getLocalResearchGateForItem,
  refreshLocalResearchGates,
  syncLocalResearchGatesIfStale,
  syncPlanetResearchGatesInPlace,
  type ExpansionMethod,
  type GameState,
  type ExtendedPlanetState,
  type PlanetTransferInput,
} from "../lib/game/gameState";
import {
  getPlanetSummary,
  getLaneView,
  getWarnings,
  canQueueItem as validateQueueItem,
  getTurnsUntilHousingCap,
  getFirstEmptyTurns,
  getFirstFreeTurnForLane,
  type LaneView,
  type LaneEntry,
} from "../lib/game/selectors";
import {
  getDependentQueueItems,
  isPrereqSatisfiedInPlan,
  type DependentQueueItem,
} from "../lib/game/validation";
import { Timeline } from "../lib/game/state";
import { getDefs } from "../lib/sim/engine/defsRegistry";
import { computePlanetScore } from "../lib/game/scoring";
import type { LaneId, PlanetState } from "../lib/sim/engine/types";
import { canDemolish, createDemolishDef, DEMOLISH_PREFIX } from "../lib/game/demolish";
import { setupLogging } from "../lib/game/logging-utils";
import { getLogger } from "../lib/game/logger";
import {
  CommandHistory,
  type CommandHistoryCheckpoint,
  buildCompactShareURL,
  buildShareURL,
  clearStateFromURL,
  decodeGameState,
  encodeCompactShareState,
  encodeGameState,
  extractPlanetConfigs,
  getEncodedStateFromURL,
  getPlanetIndex,
  getShareMetadataFromSnapshot,
  loadStateFromLocalStorage,
  loadStateFromURL,
  normaliseShareMetadata,
  replayCommands,
  saveEncodedStateToURL,
  type ReplayDrop,
  type ShareMetadata,
} from "../lib/game/urlState";
import { formatReplayDropNotice } from "../lib/game/replayNotice";
import { planOrderFromLane } from "../lib/game/queueReorder";
import { STARTING_PLANET_LIMIT } from "../lib/sim/rules/constants";
import {
  cancelGlobalResearch,
  canQueueGlobalResearch,
  getEarliestPlanetStartTurn,
  getGlobalResearchAtTurn,
  getGlobalResearchLaneView,
  getPlanetLimitAtTurn,
  getResearchCompletionTurns,
  queueGlobalResearch,
  queueGlobalResearchWait,
  reorderGlobalResearch,
} from "../lib/game/globalResearch";

// UI Components
import { HorizontalTimeline } from "../components/HorizontalTimeline";
import { PlanetDashboard, type PlanetTransferDisplay } from "../components/PlanetDashboard";
import { TabbedLaneDisplay } from "../components/QueueDisplay/TabbedLaneDisplay";
import { TabbedItemGrid } from "../components/LaneBoard/TabbedItemGrid";
import { WarningsPanel } from "../components/WarningsPanel";
import { ExportModal } from "../components/ExportModal";
import { PlanetTabs } from "../components/PlanetTabs";
import {
  AddPlanetModal,
  type LaunchSourceInfo,
  type PlanetConfig,
} from "../components/AddPlanetModal";
import {
  TransportModal,
  type TransportDestinationOption,
  type TransportSourceInfo,
} from "../components/TransportModal";
import { LaneTabs } from "../components/LaneTabs";
import { CargoCatalogPanel, CargoQueuePanel } from "../components/CargoLanePanels";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ALL_LANES, LANE_CONFIG, type WorkbenchTab } from "../lib/constants/lanes";
import { formatScore, formatWithK } from "@/components/ui/resources";
import { Bug, Link2, ListOrdered, ListPlus, ListTree, RotateCcw, Save, Upload } from "lucide-react";
import { DependencyWarningModal } from "../components/DependencyWarningModal";
import { PlanCheckDialog, type PlanCheckAction } from "../components/PlanCheckDialog";
import { UndoStack } from "../lib/game/undoStack";
import { cloneState } from "../lib/sim/engine/helpers";
import { BuildListOverviewModal, type TurnStats } from "../components/BuildListOverviewModal";
import { beginPlanGuard, diagnoseController, findShortfallChoice } from "../lib/game/planGuard";
import { describePlanProblem, problemsByEntry, type PlanProblem } from "../lib/game/planDiagnostics";
import { PlanetActionsModal } from "../components/PlanetActionsModal";
import { SavesModal } from "../components/SavesModal";
import { BuildListSelector } from "../components/BuildListSelector";
import { SharedBuildListView, buildSharedBuildListSummary } from "../components/SharedBuildListView";
import { buildSharedLaneRows } from "../lib/export/sharedViewModel";
import type { SharedViewImageInput } from "../lib/export/sharedViewImage";
import {
  clearAutosaveTimer,
  consumeRestoreIntent,
  prepareRestoreForReload,
  type AutosaveTimer,
} from "./restoreState";
import type { MultiPlanetExportData } from "../lib/export/formatters";
import { DEFAULT_TRAVEL_TICKS } from "../lib/constants/travel";
import {
  TRANSPORT_CARGO_KEYS,
  type TransportCargo,
  type TransportCargoKey,
  type TransportShipId,
} from "../lib/constants/transport";

// Persistence
import {
  pushHistory,
  migrateLegacyLocalStorage,
  saveSharedLink,
} from "../lib/persistence/savesDb";
import { buildSaveSummary, buildSaveSummaryFromConfigs } from "../lib/persistence/saveSummary";
import { BUILD_LOG_ENABLED, submitBuildLog } from "../lib/buildlog/client";

const APP_VERSION = "0.2.107";

type LoadedGameSnapshot = NonNullable<ReturnType<typeof loadStateFromURL>>;
type RestoreOptions = { shared?: boolean };
const SHARE_AUTHOR_STORAGE_KEY = "florent_share_author";
const INFINITE_CONFLICT_URL = "https://www.infiniteconflict.com/";
const DEFAULT_VIEW_TURNS = 200;
const EXTENDED_VIEW_TURNS = 400;
// Versioned so unlocks and code progress saved for the old T300 range reset to the 200-turn default.
const EXTENDED_VIEW_STORAGE_KEY = 'ic_extended_view_t400';
const WAIT_CODE_STAGE_STORAGE_KEY = 'ic_wait_code_stage_t400';

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea fallback below.
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea?.remove();
  }
}

/**
 * Turn replay drops into the player-facing notice, naming planets in replay
 * order and items by their game-data names. Null when nothing was dropped.
 */
function buildReplayNotice(drops: ReplayDrop[], replayedState: GameState): string | null {
  if (drops.length === 0) return null;
  for (const drop of drops) {
    console.warn("[replay] skipped step rejected by current rules:", drop);
  }
  const planetNames = Array.from(replayedState.planets.values(), (planet) => planet.name);
  const defs = getDefs();
  const itemNames = Object.fromEntries(Object.keys(defs).map((id) => [id, defs[id].name]));
  return formatReplayDropNotice(drops, planetNames, itemNames);
}

/** What Undo restores: one planet's plan, the global research queue and the command history. */
interface UndoSnapshot {
  planetId: string;
  planStart: PlanetState | null;
  research: GameState["globalResearch"];
  history: CommandHistoryCheckpoint;
  viewTurn: number;
}

function withPlanetMetadata(
  snapshot: PlanetState,
  existing: ExtendedPlanetState,
): ExtendedPlanetState {
  return {
    ...snapshot,
    id: existing.id,
    name: existing.name,
    startTurn: existing.startTurn,
    currentTurn: snapshot.currentTurn ?? existing.currentTurn,
    timeline: existing.timeline,
  } as ExtendedPlanetState;
}

const CARGO_SHORT_LABEL: Record<TransportCargoKey, string> = {
  metal: "M",
  mineral: "Min",
  food: "F",
  energy: "E",
  workers: "W",
  soldiers: "Sol",
  scientists: "Sci",
};

function formatTransferCargoSummary(cargo: TransportCargo): string {
  const parts: string[] = [];
  for (const key of TRANSPORT_CARGO_KEYS) {
    const amount = cargo[key];
    if (amount > 0) {
      parts.push(`${formatWithK(amount)} ${CARGO_SHORT_LABEL[key]}`);
    }
  }
  return parts.length > 0 ? parts.join(", ") : "Empty";
}

/**
 * Main game page - Multi-planet support
 *
 * Uses GameState for multi-planet management,
 * Selectors for read-only views, and new parametric UI components.
 */
export default function Home() {
  // Initialize logging utilities (disabled by default, enable via console with gameLogger.enable())
  useEffect(() => {
    setupLogging();
  }, []);

  const [commandHistory] = useState(() => new CommandHistory());
  const [gameState, setGameState] = useState<GameState>(() =>
    createInitialGameState(),
  );
  const [isMounted, setIsMounted] = useState(false);
  // Destructive actions wait here until the user confirms them in a ConfirmDialog.
  const [pendingConfirm, setPendingConfirm] = useState<
    { kind: "reset" } | { kind: "clear"; laneId: LaneId } | null
  >(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const [activeShareMetadata, setActiveShareMetadata] =
    useState<ShareMetadata | null>(null);
  const [isSharedBuildPreviewOpen, setSharedBuildPreviewOpen] = useState(false);
  const [shareListName, setShareListName] = useState("");
  const [shareAuthor, setShareAuthor] = useState("");
  // Bootstrap-once guard: React StrictMode runs effects twice in dev; we only
  // want to restore state on the first mount, otherwise the second run replays
  // commands on top of the already-restored state and double-counts everything.
  const bootstrappedRef = useRef(false);
  const lastAppliedShareRef = useRef<string | null>(null);
  const autosaveTimerRef = useRef<AutosaveTimer | null>(null);
  const restoreInProgressRef = useRef(false);

  const rememberOpenedSharedLink = useCallback(
    (encoded: string, snapshot: LoadedGameSnapshot) => {
      const share =
        getShareMetadataFromSnapshot(snapshot) ??
        normaliseShareMetadata({
          name: "Shared build list",
          author: "Unknown commander",
          sharedAt: new Date().toISOString(),
        });
      setActiveShareMetadata(share);
      setSharedBuildPreviewOpen(true);
      if (!share) return;
      if (typeof window.indexedDB === "undefined") return;

      const summary = buildSaveSummary(encoded);
      saveSharedLink({
        encoded,
        name: share.name,
        author: share.author,
        summary,
      }).catch((e) => console.warn("[saves] shared link save failed:", e));
    },
    [],
  );

  // Persistent until dismissed: plan steps the current rules rejected on load
  const [replayNotice, setReplayNotice] = useState<string | null>(null);

  const restoreShareSnapshot = useCallback(
    (
      snapshot: LoadedGameSnapshot,
      encoded?: string | null,
      options?: RestoreOptions,
    ) => {
      // Show loading indicator first, then defer heavy replay work so the browser
      // gets a chance to paint the indicator before JS blocks the thread.
      setIsReplaying(true);
      setTimeout(() => {
        let replayedState: GameState = createInitialGameState();
        const drops: ReplayDrop[] = [];
        try {
          replayedState = replayCommands(
            createInitialGameState(),
            snapshot.cmds,
            (drop) => drops.push(drop),
          );
        } finally {
          setIsReplaying(false);
        }
        setReplayNotice(buildReplayNotice(drops, replayedState));
        commandHistory.loadFromSnapshot(snapshot.cmds);
        if (encoded && options?.shared) {
          rememberOpenedSharedLink(encoded, snapshot);
        } else {
          setActiveShareMetadata(null);
          setSharedBuildPreviewOpen(false);
        }
        setGameState(() => ({
          ...replayedState,
          planets: new Map(replayedState.planets),
        }));
      }, 0);
    },
    [commandHistory, rememberOpenedSharedLink],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setShareAuthor(
        window.localStorage.getItem(SHARE_AUTHOR_STORAGE_KEY) ?? "",
      );
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!activeShareMetadata) return;
    setShareListName(activeShareMetadata.name);
    if (activeShareMetadata.author !== "Unknown commander") {
      setShareAuthor(activeShareMetadata.author);
    }
  }, [activeShareMetadata]);

  useEffect(() => {
    setIsMounted(true);
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    // Load state from URL or LocalStorage after hydration. URL wins so an
    // incoming shared build is not masked by this device's last local save.
    let urlSnapshot = loadStateFromURL();
    const encodedFromURL = getEncodedStateFromURL();

    if (urlSnapshot) {
      lastAppliedShareRef.current = encodedFromURL;
      console.log("[URL State] Loading from URL:", {
        planets: urlSnapshot.planets.length,
        commands: urlSnapshot.cmds.length,
      });
    } else {
      urlSnapshot = loadStateFromLocalStorage();
      if (urlSnapshot) {
        console.log("[URL State] Loading from LocalStorage:", {
          planets: urlSnapshot.planets.length,
          commands: urlSnapshot.cmds.length,
        });
      }
    }

    if (urlSnapshot) {
      const restoreIntent = consumeRestoreIntent(encodedFromURL);
      const hasShareMetadata =
        getShareMetadataFromSnapshot(urlSnapshot) !== null;
      const shouldRememberSharedLink = Boolean(
        encodedFromURL &&
        (restoreIntent?.shared === true ||
          (!restoreIntent && hasShareMetadata)),
      );
      restoreShareSnapshot(urlSnapshot, encodedFromURL, {
        shared: shouldRememberSharedLink,
      });
    }
  }, [restoreShareSnapshot]);

  const [showAddPlanetModal, setShowAddPlanetModal] = useState(false);
  const [expansionMethod, setExpansionMethod] = useState<ExpansionMethod>("outpost");
  const [transportShipId, setTransportShipId] = useState<TransportShipId | null>(null);
  const [planetModalTurn, setPlanetModalTurn] = useState(1);
  const [editingPlanetId, setEditingPlanetId] = useState<string | null>(null);
  const [planetActionsId, setPlanetActionsId] = useState<string | null>(null);
  const [viewTurn, setViewTurn] = useState(1);
  const [isAutoJumpEnabled, setIsAutoJumpEnabled] = useState(true);
  const [waitCodeStage, setWaitCodeStage] = useState<0 | 1 | 2>(() => {
    if (typeof window === 'undefined') return 0;
    const stored = localStorage.getItem(WAIT_CODE_STAGE_STORAGE_KEY);
    const parsed = stored ? parseInt(stored, 10) : 0;
    return (parsed === 1 || parsed === 2) ? parsed as 0 | 1 | 2 : 0;
  });
  const [showWaitCodeModal, setShowWaitCodeModal] = useState(false);
  const [extendedViewUnlocked, setExtendedViewUnlocked] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(EXTENDED_VIEW_STORAGE_KEY) === 'true';
  });
  const [waitCodeCounts, setWaitCodeCounts] = useState(() => {
    if (typeof window === 'undefined') return { awoo: 0, aroo: 0 };
    try {
      const stored = localStorage.getItem('ic_wait_code_counts');
      if (stored) {
        const parsed = JSON.parse(stored);
        return {
          awoo: typeof parsed.awoo === 'number' ? parsed.awoo : 0,
          aroo: typeof parsed.aroo === 'number' ? parsed.aroo : 0,
        };
      }
    } catch { /* ignore parse errors */ }
    return { awoo: 0, aroo: 0 };
  });
  const [error, setError] = useState<string | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showSavesModal, setShowSavesModal] = useState(false);
  const [exportSnapshot, setExportSnapshot] = useState<{
    buildingLane: LaneView;
    shipLane: LaneView;
    colonistLane: LaneView;
    researchLane: LaneView;
    currentTurn: number;
    multiPlanetData: MultiPlanetExportData;
    viewImage?: SharedViewImageInput;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("building");
  // Mobile-only toggle between Build (Add to Queue) and Queue (Planet Queue) panels.
  // Both render side-by-side on md+ screens; on mobile only the active one is shown.
  const [mobileView, setMobileView] = useState<"build" | "queue">("build");
  useEffect(() => {
    if (activeShareMetadata) {
      setMobileView("queue");
    }
  }, [activeShareMetadata]);
  // Transient toast message; null when nothing to show. Auto-clears after 3s.
  const [toast, setToast] = useState<string | null>(null);
  const [pendingCancellation, setPendingCancellation] = useState<{
    laneId: "building" | "ship" | "colonist" | "research";
    entry: LaneEntry;
    brokenDependencies: DependentQueueItem[];
  } | null>(null);
  // Items auto-removed due to cascade dependency failure after a cancel
  const [cascadeWarnings, setCascadeWarnings] = useState<
    Array<{
      entryId: string;
      laneId: string;
      reason: string;
    }>
  >([]);

  // Undo history for queue changes; undoLabel mirrors the newest step for the Undo button.
  const undoStackRef = useRef(new UndoStack<UndoSnapshot>());
  const [undoLabel, setUndoLabel] = useState<string | null>(null);
  const bumpUndo = useCallback(() => setUndoLabel(undoStackRef.current.peekLabel), []);

  const resetToCleanState = useCallback(
    (message?: string) => {
      commandHistory.clear();
      undoStackRef.current.clear();
      bumpUndo();
      lastAppliedShareRef.current = null;
      setActiveShareMetadata(null);
      setSharedBuildPreviewOpen(false);
      setGameState(createInitialGameState());
      setViewTurn(1);
      setWaitCodeStage(0);
      setShowWaitCodeModal(false);
      setExtendedViewUnlocked(false);
      setWaitCodeCounts({ awoo: 0, aroo: 0 });
      localStorage.removeItem(WAIT_CODE_STAGE_STORAGE_KEY);
      localStorage.removeItem(EXTENDED_VIEW_STORAGE_KEY);
      localStorage.removeItem('ic_wait_code_counts');
      setPendingCancellation(null);
      setCascadeWarnings([]);
      setError(null);
      clearStateFromURL();
      if (message) {
        setToast(message);
        setTimeout(() => setToast(null), 3000);
      }
    },
    [commandHistory, bumpUndo],
  );

  useEffect(() => {
    const handleHashChange = () => {
      const encoded = getEncodedStateFromURL();
      if (!encoded) {
        resetToCleanState("Build list reset");
        return;
      }
      if (encoded === lastAppliedShareRef.current) return;

      const snapshot = decodeGameState(encoded);
      if (!snapshot) {
        setError("Shared build link could not be loaded.");
        return;
      }

      lastAppliedShareRef.current = encoded;
      const restoreIntent = consumeRestoreIntent(encoded);
      const hasShareMetadata = getShareMetadataFromSnapshot(snapshot) !== null;
      const restoredAsShared =
        restoreIntent?.shared === true || (!restoreIntent && hasShareMetadata);
      restoreShareSnapshot(snapshot, encoded, {
        shared: restoredAsShared,
      });
      setToast(
        restoredAsShared
          ? "Shared build list loaded from link"
          : "Build list loaded from link",
      );
      setTimeout(() => setToast(null), 3000);
    };

    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [resetToCleanState, restoreShareSnapshot]);

  // Get current planet ID (only changes when switching planets, not on every mutation)
  const currentPlanetId = gameState.currentPlanetId;

  // Get current planet - memoize based on planet ID, not entire gameState
  const currentPlanet = useMemo(() => {
    return gameState.planets.get(currentPlanetId) || null;
  }, [gameState.planets, currentPlanetId]);
  const planTurn = currentPlanet?.startTurn ?? 1;

  // Initialize controller for the current planet and timeline identity.
  // Ordinary queue mutations preserve the same timeline cache; planet edits replace it.
  const controller = useMemo(() => {
    if (!currentPlanet || !currentPlanet.timeline) {
      return null;
    }
    return new GameController(currentPlanet, currentPlanet.timeline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPlanetId, currentPlanet?.timeline]);

  // Note: viewTurn is synced synchronously in handlePlanetSwitch/handleCreatePlanet
  // to avoid render timing issues with planets that have different start turns

  // One-time migration of any pre-IndexedDB localStorage save into the history store.
  useEffect(() => {
    migrateLegacyLocalStorage(buildSaveSummary).catch((e) =>
      console.warn("[saves] migration failed:", e),
    );
  }, []);

  // Auto-save to URL + IndexedDB history on state changes (debounced).
  useEffect(() => {
    if (restoreInProgressRef.current) return;
    clearAutosaveTimer(autosaveTimerRef);

    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      if (restoreInProgressRef.current) return;

      try {
        const planetConfigs = extractPlanetConfigs(gameState);
        const commands = commandHistory.getCommands();

        // Only save if we have commands (don't save empty initial state)
        if (commands.length > 0) {
          const encoded = encodeGameState(
            planetConfigs,
            commands,
            activeShareMetadata,
          );
          saveEncodedStateToURL(encoded);
          lastAppliedShareRef.current = encoded;

          if (getLogger().isEnabled()) {
            console.log("[URL State] Saved:", {
              planets: planetConfigs.length,
              commands: commands.length,
              urlLength: window.location.href.length,
              encodedLength: encoded.length,
            });
          }

          // Push to IndexedDB ring buffer so the user can revert auto-saves.
          // pushHistory dedupes against the most-recent identical encoded payload.
          const summary = buildSaveSummaryFromConfigs(
            planetConfigs as Array<{ n?: string }>,
            commands,
            activeShareMetadata
          );
          pushHistory(encoded, summary).catch((e) =>
            console.warn("[saves] history push failed:", e),
          );
        }
      } catch (error) {
        console.error("[URL State] Failed to save:", error);
      }
    }, 1000); // Debounce: wait 1 second after last change

    return () => clearAutosaveTimer(autosaveTimerRef);
  }, [gameState, commandHistory, activeShareMetadata]);

  // Discreetly log qualifying plans to the write-only Lupus collector after 30s idle.
  useEffect(() => {
    if (!BUILD_LOG_ENABLED || !isMounted || restoreInProgressRef.current) return;
    if (commandHistory.getCommands().length === 0) return;

    const timer = setTimeout(() => {
      if (restoreInProgressRef.current) return;
      try {
        const encoded = encodeCompactShareState(gameState, activeShareMetadata);
        void submitBuildLog(gameState, encoded, {
          name: activeShareMetadata?.name,
          author: activeShareMetadata?.author,
          appVersion: APP_VERSION,
        });
      } catch {
        // Ignore encoding failures for background logging.
      }
    }, 30_000);

    return () => clearTimeout(timer);
  }, [isMounted, gameState, commandHistory, activeShareMetadata]);
  // Memoize currentState to ensure React detects changes when viewTurn changes.
  // gameState is intentionally a dep so queue mutations re-run getStateAtTurn —
  // the controller mutates its internal timeline outside React's awareness.
  const currentState = useMemo(() => {
    if (!controller) return undefined;
    return controller.getStateAtTurn(viewTurn);
    // The controller mutates its timeline outside React; gameState is a deliberate cache-busting dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, viewTurn, gameState]);

  useEffect(() => {
    if (waitCodeStage === 2 && viewTurn === 123 && !extendedViewUnlocked) {
      setShowWaitCodeModal(true);
      setWaitCodeStage(0); // The code is spent once the dialog opens
    }
  }, [waitCodeStage, viewTurn, extendedViewUnlocked]);

  useEffect(() => {
    if (!extendedViewUnlocked) return;
    setGameState((prev) => {
      let changed = false;
      for (const planet of prev.planets.values()) {
        if (
          planet.timeline &&
          planet.timeline.getTotalTurns() < EXTENDED_VIEW_TURNS
        ) {
          planet.timeline.extendToTotalTurns(EXTENDED_VIEW_TURNS);
          changed = true;
        }
      }
      if (!changed) return prev;
      return { ...prev, planets: new Map(prev.planets) };
    });
  }, [extendedViewUnlocked, gameState.planets]);

  // Persist easter egg state to localStorage
  useEffect(() => {
    localStorage.setItem(WAIT_CODE_STAGE_STORAGE_KEY, String(waitCodeStage));
  }, [waitCodeStage]);

  useEffect(() => {
    localStorage.setItem(EXTENDED_VIEW_STORAGE_KEY, String(extendedViewUnlocked));
  }, [extendedViewUnlocked]);

  useEffect(() => {
    localStorage.setItem('ic_wait_code_counts', JSON.stringify(waitCodeCounts));
  }, [waitCodeCounts]);

  const totalTurns = controller?.getTotalTurns() || DEFAULT_VIEW_TURNS;
  const planetTimelineEndTurn = currentPlanet
    ? currentPlanet.startTurn + totalTurns - 1
    : totalTurns;
  const timelineMaxTurn = Math.max(
    extendedViewUnlocked ? EXTENDED_VIEW_TURNS : DEFAULT_VIEW_TURNS,
    planetTimelineEndTurn,
    viewTurn,
  );
  const currentPlanetNumber = useMemo(() => {
    if (!currentPlanet) return 0;
    return Array.from(gameState.planets.keys()).indexOf(currentPlanet.id) + 1;
  }, [currentPlanet, gameState.planets]);
  const planetLimitAtStart = useMemo(() => {
    if (!currentPlanet) return 0;
    return getPlanetLimitAtTurn(gameState, currentPlanet.startTurn);
  }, [gameState, currentPlanet]);

  const addPlanetBlockReason = useMemo(() => {
    const nextPlanetNumber = gameState.planets.size + 1;
    if (nextPlanetNumber <= STARTING_PLANET_LIMIT) return null;
    const earliest = getEarliestPlanetStartTurn(gameState, nextPlanetNumber, viewTurn);
    if (earliest !== null) return null;
    return `Planet limit ${nextPlanetNumber} is not unlocked or scheduled in the research queue.`;
  }, [gameState, viewTurn]);

  const currentPlanetIndex = useMemo(
    () => getPlanetIndex(gameState, currentPlanetId),
    [gameState, currentPlanetId],
  );

  const currentLaunchSource = useMemo<LaunchSourceInfo | undefined>(() => {
    if (!currentPlanet || currentPlanetIndex < 0) return undefined;
    return {
      planetIndex: currentPlanetIndex,
      planetName: currentPlanet.name,
      departureTurn: planetModalTurn,
      availableSoldiers: Math.floor(currentState?.population.soldiers ?? 0),
    };
  }, [currentPlanet, currentPlanetIndex, planetModalTurn, currentState]);

  const currentTransportSource = useMemo<TransportSourceInfo | null>(() => {
    if (!currentPlanet || !currentState || !transportShipId || currentPlanetIndex < 0) return null;
    return {
      index: currentPlanetIndex,
      name: currentPlanet.name,
      departureTurn: viewTurn,
      availableShips: currentState.completedCounts[transportShipId] ?? 0,
      stocks: {
        metal: currentState.stocks.metal,
        mineral: currentState.stocks.mineral,
        food: currentState.stocks.food,
        energy: currentState.stocks.energy,
      },
      workersIdle: currentState.population.workersIdle,
      soldiers: currentState.population.soldiers,
      scientists: currentState.population.scientists,
    };
  }, [currentPlanet, currentState, transportShipId, currentPlanetIndex, viewTurn]);

  const transportDestinations = useMemo<TransportDestinationOption[]>(() => {
    const list: TransportDestinationOption[] = [];
    const planetsArr = Array.from(gameState.planets.values());
    for (let idx = 0; idx < planetsArr.length; idx++) {
      if (idx === currentPlanetIndex) continue;
      const p = planetsArr[idx];
      list.push({
        index: idx,
        label: `P${idx + 1}`,
        name: p.name,
        startTurn: p.startTurn,
      });
    }
    return list;
  }, [gameState.planets, currentPlanetIndex]);

  const currentPlanetTransfers = useMemo<PlanetTransferDisplay[]>(() => {
    if (currentPlanetIndex < 0 || gameState.transfers.length === 0) return [];
    const planetsArr = Array.from(gameState.planets.values());
    const items: PlanetTransferDisplay[] = [];
    for (const tr of gameState.transfers) {
      if (tr.sourcePlanetIndex !== currentPlanetIndex && tr.destPlanetIndex !== currentPlanetIndex) {
        continue;
      }
      const direction: "out" | "in" = tr.sourcePlanetIndex === currentPlanetIndex ? "out" : "in";
      const peerIdx = direction === "out" ? tr.destPlanetIndex : tr.sourcePlanetIndex;
      const peer = planetsArr[peerIdx];
      const sourcePlanet = planetsArr[tr.sourcePlanetIndex];
      const destPlanet = planetsArr[tr.destPlanetIndex];
      const arrivalTurn = tr.departureTurn + tr.travelTicks;
      const departureWarning = sourcePlanet?.timeline?.getStateAtTurn(tr.departureTurn)?.transferWarnings?.[tr.id];
      const arrivalWarning =
        destPlanet && arrivalTurn < destPlanet.startTurn
          ? `Arrives on T${arrivalTurn} before ${destPlanet.name} starts (T${destPlanet.startTurn})`
          : undefined;
      items.push({
        id: tr.id,
        direction,
        peerName: peer ? `P${peerIdx + 1} ${peer.name}` : `P${peerIdx + 1}`,
        shipId: tr.shipId,
        shipName: getDefs()[tr.shipId]?.name ?? tr.shipId,
        shipCount: tr.shipCount,
        departureTurn: tr.departureTurn,
        arrivalTurn,
        cargoSummary: formatTransferCargoSummary(tr.cargo),
        warning: departureWarning ?? arrivalWarning,
      });
    }
    return items.sort((a, b) => a.departureTurn - b.departureTurn);
  }, [gameState.transfers, gameState.planets, currentPlanetIndex]);
  const planetUnavailableReason = useMemo(() => {
    if (!currentPlanet) return "No planet selected.";
    if (currentPlanetNumber > STARTING_PLANET_LIMIT && currentPlanetNumber > planetLimitAtStart) {
      return `${currentPlanet.name} is blocked by planet-limit research at T${currentPlanet.startTurn}.`;
    }
    if (viewTurn < currentPlanet.startTurn) {
      return `${currentPlanet.name} starts on T${currentPlanet.startTurn} and does not exist yet at T${viewTurn}.`;
    }
    if (!currentState) {
      return `${currentPlanet.name} has no simulated state at T${viewTurn}.`;
    }
    return null;
  }, [
    currentPlanet,
    currentPlanetNumber,
    planetLimitAtStart,
    viewTurn,
    currentState,
  ]);
  const isPlanetViewAvailable = planetUnavailableReason === null;

  const defs = getDefs();

  // Global score across all planets (structures + ships + colonists)
  const globalScore = useMemo(() => {
    let total = 0;
    for (const [, planet] of gameState.planets) {
      if (viewTurn < planet.startTurn) continue;
      const planetState = planet.timeline?.getStateAtTurn(viewTurn);
      if (!planetState) continue;
      const planetSummary = getPlanetSummary(planetState);
      total += computePlanetScore(planetSummary, defs);
    }
    return total;
  }, [gameState.planets, viewTurn, defs]);

  const globalResearch = useMemo(
    () => getGlobalResearchAtTurn(gameState, viewTurn),
    [gameState, viewTurn],
  );
  const researchCompletionTurns = useMemo(
    () => getResearchCompletionTurns(gameState),
    [gameState],
  );
  const effectivePlanetLimit = useMemo(
    () => globalResearch.planetLimit,
    [globalResearch.planetLimit],
  );

  // Helper: Enrich resource-delayed entries with the specific missing-resource text.
  // Called after enrichEntriesWithValidation so both passes are independent.
  const enrichEntriesWithDelay = useCallback(
    (entries: LaneEntry[]): LaneEntry[] => {
      if (!controller) return entries;
      // Fast path: return original reference when no entries need enrichment.
      // Preserves referential equality for downstream useMemos.
      if (!entries.some(e => e.resourceDelayed)) return entries;
      return entries.map((entry, i) => {
        if (!entry.resourceDelayed) return entry;
        const prevEntry = entries[i - 1];
        if (!prevEntry?.isAutoWait) return entry;
        const gapTurn = prevEntry.startTurn;
        if (gapTurn === undefined) return entry;
        const stateAtGap = controller.getStateAtTurn(gapTurn);
        if (!stateAtGap) return entry;
        const def = getDefs()[entry.itemId];
        const costs = (def?.costsPerUnit ?? {}) as unknown as Record<string, number>;
        const stocks = stateAtGap.stocks as unknown as Record<string, number>;
        const qty = entry.quantity;

        const resLabel: Record<string, string> = {
          metal: 'Metal', mineral: 'Mineral', food: 'Food',
          energy: 'Energy', research_points: 'Research',
        };

        const lacking: string[] = [];
        for (const [res, costPerUnit] of Object.entries(costs)) {
          if (res === 'workers' || typeof costPerUnit !== 'number' || costPerUnit <= 0) continue;
          const needed = costPerUnit * qty;
          const have = stocks[res] ?? 0;
          if (have < needed) {
            lacking.push(`${resLabel[res] ?? res}: need ${needed}, have ${Math.floor(have)}`);
          }
        }
        if (typeof costs.workers === 'number' && costs.workers > 0) {
          const needed = costs.workers * qty;
          const have = stateAtGap.population?.workersIdle ?? 0;
          if (have < needed) lacking.push(`Workers: need ${needed}, have ${have}`);
        }

        const reason = lacking.length > 0
          ? `Can't start on time — ${lacking.join('; ')}`
          : 'Waiting for resources to accumulate';
        return { ...entry, resourceDelayReason: reason };
      });
    },
    [controller],
  );

  // Use selectors for UI data - re-compute when state changes
  // These hooks must be called unconditionally (Rules of Hooks)
  const summary = useMemo(() => {
    if (!currentState) return null;
    const base = getPlanetSummary(currentState);
    return {
      ...base,
      stocks: {
        ...base.stocks,
        research_points: globalResearch.stock,
      },
      outputsPerTurn: {
        ...base.outputsPerTurn,
        research_points: globalResearch.outputPerTurn,
      },
      planetLimit: globalResearch.planetLimit,
      queueLength: globalResearch.queueLength,
      completedResearch: globalResearch.completed,
    };
  }, [currentState, globalResearch]);

  // To display the full queue regardless of the turn slider, read a simulated
  // future state so delayed prerequisites have their actual start/completion turns.
  const fullPlanState = useMemo(() => {
    if (!controller) return undefined;
    return controller.getStateAtTurn(planetTimelineEndTurn);
    // The controller mutates its timeline outside React; gameState is a deliberate cache-busting dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, planetTimelineEndTurn, gameState]);

  // Reorder commands edit the plan at its start, so drag/arrow targets use that queue order
  // rather than row statuses at the viewed turn (which may be past the whole queue).
  const reorderPlan = useMemo(() => {
    if (activeTab === "cargo") return null;
    if (activeTab === "research") return planOrderFromLane(gameState.globalResearch.lane, true);
    const lane = controller?.getStateAtTurn(planTurn)?.lanes[activeTab];
    return lane ? planOrderFromLane(lane, false) : null;
    // gameState is a deliberate cache-busting dep: the controller mutates its timeline outside React.
  }, [controller, planTurn, activeTab, gameState]);

  // Helper to adjust the status of the global queue items relative to the current viewTurn
  const getAdjustedLaneView = useCallback(
    (laneId: "building" | "ship" | "colonist" | "research") => {
      if (!fullPlanState) return null;
      const view = getLaneView(fullPlanState, laneId);

      // Return a NEW view — mutating the selector result would corrupt any
      // other consumer holding the same object.
      return {
        ...view,
        entries: view.entries.map((entry) => {
          let status = entry.status;
          const start = entry.startTurn ?? entry.queuedTurn ?? 0;
          const finish = entry.completionTurn ?? entry.eta ?? 999;

          if (finish <= viewTurn) {
            status = "completed";
          } else if (start <= viewTurn && viewTurn < finish) {
            status = "active";
          } else {
            status = "pending";
          }
          return { ...entry, status };
        }),
      };
    },
    [fullPlanState, viewTurn],
  );

  const buildingLane = useMemo(
    () => getAdjustedLaneView("building"),
    [getAdjustedLaneView],
  );
  const shipLane = useMemo(
    () => getAdjustedLaneView("ship"),
    [getAdjustedLaneView],
  );
  const colonistLane = useMemo(
    () => getAdjustedLaneView("colonist"),
    [getAdjustedLaneView],
  );
  const globalResearchLane = useMemo(
    () => getGlobalResearchLaneView(gameState, viewTurn),
    [gameState, viewTurn],
  );

  const currentBuilds = useMemo(() => {
    const formatActiveItem = (
      item: PlanetState["lanes"][LaneId]["active"] | LaneView["entries"][number] | null | undefined,
      defs: Record<string, { name?: string }>
    ) => {
      if (!item) return null;
      if (item.isWait) {
        const turns = Math.max(1, item.turnsRemaining ?? 1);
        return `Wait ${turns}T`;
      }
      const name = defs[item.itemId]?.name || item.itemId;
      return item.quantity > 1 ? `${name} ×${item.quantity}` : name;
    };
    const planetDefs = getDefs();
    const researchActive = globalResearchLane?.entries.find(
      (entry) => entry.status === "active",
    );

    return {
      building: formatActiveItem(currentState?.lanes.building.active, planetDefs),
      ship: formatActiveItem(currentState?.lanes.ship.active, planetDefs),
      colonist: formatActiveItem(currentState?.lanes.colonist.active, planetDefs),
      research: formatActiveItem(researchActive, planetDefs),
    };
  }, [currentState, globalResearchLane]);

  const warnings = useMemo(
    () => (currentState ? getWarnings(currentState) : []),
    [currentState],
  );

  // Standing problems of the current planet's plan, shown in the queue, on the timeline and in the alert slot.
  const planProblems = useMemo(() => {
    if (!controller || !isPlanetViewAvailable) return [];
    return diagnoseController(controller, planTurn).problems;
    // The controller mutates its timeline outside React; gameState is a deliberate cache-busting dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, planTurn, gameState, isPlanetViewAvailable]);
  const nameOfItem = useCallback((id: string) => defs[id]?.name ?? id, [defs]);
  const problemMarkers = useMemo(
    () => planProblems.map((problem) => {
      const text = describePlanProblem(problem, nameOfItem);
      return { turn: problem.turn, endTurn: problem.endTurn, label: `${text.title} (${text.detail})` };
    }),
    [planProblems, nameOfItem],
  );

  // Merge the last action error, engine warnings and cascade-removal notices into the inline alert slot.
  // Errors and cascade notices are reset by the next user action, so they auto-clear.
  const allWarnings = useMemo(() => {
    const cascadeItems = cascadeWarnings.map((w) => ({
      type: "QUEUE_CASCADE_REMOVAL" as const,
      message: `Auto-removed: ${w.reason}`,
      severity: "warning" as const,
    }));
    const errorItems = error ? [{ type: "ACTION_ERROR" as const, message: error, severity: "error" as const }] : [];
    const first = problemMarkers[0];
    const planItems = first
      ? [{
          type: "PLAN_PROBLEM" as const,
          message: `${problemMarkers.length} plan problem${problemMarkers.length === 1 ? "" : "s"}, first at T${first.turn}: ${first.label}`,
          severity: "error" as const,
        }]
      : [];
    const researchItems = (globalResearchLane?.entries ?? [])
      .filter((entry) => entry.invalid && entry.invalidReason)
      .slice(0, 1)
      .map((entry) => ({
        type: "PLAN_PROBLEM" as const,
        message: `Research: ${entry.itemName} — ${entry.invalidReason}`,
        severity: "error" as const,
      }));
    const transferItems = currentPlanetTransfers
      .filter((tr) => tr.warning)
      .slice(0, 1)
      .map((tr) => ({
        type: "PLAN_PROBLEM" as const,
        message: `Cargo (${tr.peerName}): ${tr.warning}`,
        severity: "error" as const,
      }));
    return [...errorItems, ...planItems, ...researchItems, ...transferItems, ...warnings, ...cascadeItems];
  }, [error, warnings, cascadeWarnings, problemMarkers, globalResearchLane, currentPlanetTransfers]);

  // Calculate first empty turn for each lane (for timeline quick jump buttons).
  // gameState is intentionally a dep so queue mutations re-evaluate (controller mutates
  // its timeline outside React's awareness — same pattern as currentState/fullPlanState).
  const firstEmptyTurns = useMemo(() => {
    if (!controller) return { building: null, ship: null, colonist: null };
    const getState = (turn: number) => controller.getStateAtTurn(turn);
    return getFirstEmptyTurns(getState, planTurn, planetTimelineEndTurn);
    // The controller mutates its timeline outside React; gameState is a deliberate cache-busting dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, planetTimelineEndTurn, gameState, planTurn]);

  // Planet stats at the start of a turn for the build-list overview (RP comes from the global pool).
  const overviewStatsAt = useCallback(
    (turn: number): TurnStats | null => {
      const state = controller?.getStateAtTurn(turn);
      if (!state) return null;
      const summary = getPlanetSummary(state);
      const research = getGlobalResearchAtTurn(gameState, turn);
      const pick = (values: Record<string, number>, rp: number) => ({
        metal: values.metal ?? 0,
        mineral: values.mineral ?? 0,
        food: values.food ?? 0,
        energy: values.energy ?? 0,
        research_points: rp,
      });
      return {
        stocks: pick(summary.stocks, research.stock),
        income: pick(summary.outputsPerTurn as unknown as Record<string, number>, research.outputPerTurn),
        population: {
          workers: summary.population.workersTotal,
          soldiers: summary.population.soldiers,
          scientists: summary.population.scientists,
        },
      };
    },
    [controller, gameState],
  );

  // Queue rows that a plan problem points at get the invalid outline and the reason.
  const problemMarks = useMemo(
    () => problemsByEntry(
      planProblems,
      [...(buildingLane?.entries ?? []), ...(shipLane?.entries ?? []), ...(colonistLane?.entries ?? [])],
      nameOfItem,
    ),
    [planProblems, buildingLane, shipLane, colonistLane, nameOfItem],
  );
  const markPlanProblems = useCallback(
    <T extends { id: string; invalid?: boolean }>(entries: T[]): T[] => {
      if (problemMarks.size === 0) return entries;
      return entries.map((entry) => {
        const reason = problemMarks.get(entry.id);
        return reason && !entry.invalid ? { ...entry, invalid: true, invalidReason: reason } : entry;
      });
    },
    [problemMarks],
  );

  // Enrich all lanes with delay hints and standing plan problems
  const enrichedLanes = useMemo(
    () => ({
      building: buildingLane
        ? {
            ...buildingLane,
            entries: markPlanProblems(enrichEntriesWithDelay(buildingLane.entries)),
          }
        : null,
      ship: shipLane
        ? {
            ...shipLane,
            entries: markPlanProblems(enrichEntriesWithDelay(shipLane.entries)),
          }
        : null,
      colonist: colonistLane
        ? {
            ...colonistLane,
            entries: markPlanProblems(enrichEntriesWithDelay(colonistLane.entries)),
          }
        : null,
      research: globalResearchLane
        ? {
            ...globalResearchLane,
            entries: enrichEntriesWithDelay(globalResearchLane.entries),
          }
        : null,
    }),
    [
      buildingLane,
      shipLane,
      colonistLane,
      globalResearchLane,
      enrichEntriesWithDelay,
      markPlanProblems,
    ],
  );

  // Destructure for backward compatibility
  const {
    building: enrichedBuildingLane,
    ship: enrichedShipLane,
    colonist: enrichedColonistLane,
    research: enrichedResearchLane,
  } = enrichedLanes;

  // Live count of non-completed queue items across all lanes (used in header badge)
  const totalQueuedItems = useMemo(() => {
    const countNonCompleted = (lane: typeof enrichedBuildingLane) =>
      lane ? lane.entries.filter((e) => e.status !== "completed").length : 0;
    return (
      countNonCompleted(enrichedLanes.building) +
      countNonCompleted(enrichedLanes.ship) +
      countNonCompleted(enrichedLanes.colonist) +
      countNonCompleted(enrichedLanes.research)
    );
  }, [enrichedLanes]);

  // Turn deck spectrum: the inclusive turn span of every non-wait queue entry, per lane.
  const laneSpans = useMemo(() => {
    const toSpans = (lane: LaneView | null | undefined) =>
      (lane?.entries ?? []).flatMap((entry) => {
        const start = entry.startTurn ?? entry.queuedTurn;
        const end = entry.completionTurn ?? entry.eta;
        if (entry.isWait || entry.isAutoWait || start == null || end == null) return [];
        const label = entry.quantity > 1 ? `${entry.itemName} ×${entry.quantity}` : entry.itemName;
        return [{ start, end, label }];
      });
    return {
      building: toSpans(enrichedLanes.building),
      ship: toSpans(enrichedLanes.ship),
      colonist: toSpans(enrichedLanes.colonist),
      research: toSpans(enrichedLanes.research),
    };
  }, [enrichedLanes]);

  // Get available items for each lane - must be before early return
  const availableItems = useMemo(() => {
    const items: Record<string, any> = {};
    Object.entries(defs).forEach(([id, def]) => {
      items[id] = def;
    });
    return items;
  }, [defs]);

  // Set of structure IDs that are safe to schedule for demolition at the current view.
  const demolishableIds = useMemo((): ReadonlySet<string> => {
    if (!currentState) return new Set();
    return new Set(
      Object.keys(currentState.completedCounts).filter((id) =>
        !id.startsWith(DEMOLISH_PREFIX) && canDemolish(id, currentState, defs)
      )
    );
  }, [currentState, defs]);

  // canQueueItem callback - must be before early return
  // Uses smart first-free-turn validation: evaluates the item against the state
  // at the turn when it would actually activate, not hardcoded T1.
  const canQueueItem = useCallback(
    (itemId: string, quantity: number) => {
      if (!itemId) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason: "No item selected",
        };
      }

      const def = defs[itemId];
      if (!def) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason: "Unknown item",
        };
      }

      if (!controller) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason: "No controller available",
        };
      }

      if (def.lane === "research") {
        const check = canQueueGlobalResearch(gameState, itemId);
        return {
          allowed: check.allowed,
          canQueueEventually: check.allowed,
          waitTurnsNeeded: 0,
          blockers: check.allowed
            ? []
            : [
                {
                  type: "PREREQUISITE",
                  message: check.reason || "Cannot queue research",
                },
              ],
          reason: check.reason === "REQ_MISSING" ? "REQ_MISSING" : check.reason,
        };
      }

      if (!isPlanetViewAvailable) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason:
            planetUnavailableReason || "Planet is not active at this turn",
        };
      }

      // Get the T1 state (where the full plan lives) to calculate first-free turn
      const t1State = controller.getStateAtTurn(planTurn);
      if (!t1State) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason: "Invalid turn",
        };
      }

      // Find the first turn when this lane will be free to activate the item
      const firstFreeTurn = getFirstFreeTurnForLane(t1State, def.lane);

      // Validate against the state at that future turn (or T1 if lane is empty)
      const validationTurn = Math.max(1, firstFreeTurn);
      const baseValidationState =
        controller.getStateAtTurn(validationTurn) ?? t1State;
      const researchGate = getLocalResearchGateForItem(
        gameState,
        itemId,
        validationTurn,
        defs,
        researchCompletionTurns,
      );
      if (researchGate.blockedResearch.length > 0) {
        return {
          allowed: false,
          canQueueEventually: false,
          waitTurnsNeeded: 0,
          blockers: [],
          reason: "REQ_MISSING",
        };
      }

      const researchReadyTurn = researchGate.minStartTurn;
      const validationState = {
        ...baseValidationState,
        completedResearch: Array.from(
          new Set([
            ...(baseValidationState.completedResearch || []),
            ...researchGate.completedResearch,
            ...researchGate.scheduledResearch,
          ]),
        ),
      };

      const baseResult = validateQueueItem(validationState, itemId, quantity);
      let finalResult = baseResult;
      if (
        researchReadyTurn !== undefined &&
        researchReadyTurn > validationTurn &&
        baseResult.canQueueEventually !== false
      ) {
        const turnsUntilReady = researchReadyTurn - validationTurn;
        finalResult = {
          ...baseResult,
          allowed: false,
          canQueueEventually: true,
          waitTurnsNeeded: Math.max(
            baseResult.waitTurnsNeeded ?? 0,
            turnsUntilReady,
          ),
          blockers: [
            ...(baseResult.blockers || []),
            {
              type: "PREREQUISITE",
              turnsUntilReady,
              message: `Waiting for scheduled research (${turnsUntilReady} turns)`,
            },
          ],
        };
      }

      // waitTurnsNeeded is measured from firstFreeTurn (the turn AFTER the last
      // queue item finishes). The user wants the gap between the last item's
      // completion turn and the new item's start, which is waitTurnsNeeded + 1
      // when the lane is non-empty. Empty-lane case (firstFreeTurn === currentTurn)
      // is already correct.
      const laneHasItems = firstFreeTurn > (t1State.currentTurn ?? planTurn);
      if (laneHasItems && (finalResult.waitTurnsNeeded ?? 0) > 0) {
        finalResult = {
          ...finalResult,
          waitTurnsNeeded: (finalResult.waitTurnsNeeded ?? 0) + 1,
        };
      }

      return finalResult;
    },
    [
      defs,
      controller,
      gameState,
      researchCompletionTurns,
      planTurn,
      isPlanetViewAvailable,
      planetUnavailableReason,
    ],
  );

  const editingPlanetConfig = useMemo<PlanetConfig | undefined>(() => {
    if (!editingPlanetId) return undefined;
    const planet = gameState.planets.get(editingPlanetId);
    if (!planet) return undefined;

    const initialState =
      planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
    return {
      name: planet.name,
      startTurn: planet.startTurn,
      abundance: initialState.abundance,
      space: {
        groundCap: initialState.space.groundCap,
        orbitalCap: initialState.space.orbitalCap,
      },
      starting: {
        workersTotal: initialState.population.workersTotal,
        structures: {
          metal_mine: initialState.completedCounts.metal_mine ?? 0,
          mineral_extractor:
            initialState.completedCounts.mineral_extractor ?? 0,
          farm: initialState.completedCounts.farm ?? 0,
          solar_generator: initialState.completedCounts.solar_generator ?? 0,
        },
      },
    };
  }, [editingPlanetId, gameState.planets]);

  // Planet management handlers
  const handlePlanetSwitch = useCallback(
    (planetId: string) => {
      if (!planetId || !gameState.planets.has(planetId)) {
        setError(`Planet ${planetId || "unknown"} does not exist`);
        return;
      }
      // Keep the viewed turn unchanged when switching between planets.
      setCascadeWarnings([]);
      setGameState((prev) => switchPlanet(prev, planetId));
    },
    [gameState],
  );

  const handleStartExpansion = useCallback(
    (method: ExpansionMethod) => {
      setError(null);
      if (addPlanetBlockReason) {
        setError(addPlanetBlockReason);
        return;
      }
      setEditingPlanetId(null);
      setExpansionMethod(method);
      setPlanetModalTurn(viewTurn);
      setShowAddPlanetModal(true);
    },
    [addPlanetBlockReason, viewTurn],
  );

  const handleColonizeFromStockpile = useCallback(
    () => handleStartExpansion("outpost"),
    [handleStartExpansion],
  );

  const handleInvadeFromStockpile = useCallback(
    () => handleStartExpansion("invasion"),
    [handleStartExpansion],
  );

  const handleOpenTransport = useCallback((shipId: TransportShipId) => {
    setError(null);
    setTransportShipId(shipId);
  }, []);

  const handleCreateTransfer = useCallback(
    (input: PlanetTransferInput) => {
      try {
        setError(null);
        const { gameState: nextState, transferId } = addTransfer(gameState, input);
        commandHistory.recordTransfer(input, transferId);
        setGameState(nextState);
        setTransportShipId(null);
        return true;
      } catch (e) {
        setError((e as Error).message || "Failed to schedule transport");
        return false;
      }
    },
    [gameState, commandHistory],
  );

  const handleCancelTransfer = useCallback(
    (transferId: string) => {
      try {
        setError(null);
        const nextState = removeTransfer(gameState, transferId);
        commandHistory.recordCancelTransfer(transferId);
        setGameState(nextState);
      } catch (e) {
        setError((e as Error).message || "Failed to cancel transport");
      }
    },
    [gameState, commandHistory],
  );

  const handleEditPlanet = useCallback(
    (planetId: string) => {
      if (planetId === "planet-1") return;
      const planet = gameState.planets.get(planetId);
      if (!planet) return;
      setError(null);
      setPlanetActionsId(planetId);
    },
    [gameState.planets],
  );

  const handleOpenModifyPlanet = useCallback(
    (planetId: string) => {
      const planet = gameState.planets.get(planetId);
      if (!planet) return;
      setPlanetActionsId(null);
      setEditingPlanetId(planetId);
      setPlanetModalTurn(planet.startTurn);
      setShowAddPlanetModal(true);
    },
    [gameState.planets],
  );

  const handleDeletePlanet = useCallback(
    (planetId: string) => {
      try {
        const planetIdx = Array.from(gameState.planets.keys()).indexOf(planetId);
        const newGameState = removePlanet(gameState, planetId);
        commandHistory.recordDeletePlanet(planetIdx);
        setPlanetActionsId(null);
        setGameState(newGameState);
      } catch (e) {
        setError((e as Error).message || "Failed to remove planet");
        setPlanetActionsId(null);
      }
    },
    [gameState, commandHistory],
  );

  const handleCreatePlanet = useCallback(
    (config: PlanetConfig) => {
      try {
        if (editingPlanetId) {
          const updated = updatePlanetConfig(
            gameState,
            editingPlanetId,
            config,
          );
          const planetIdx = getPlanetIndex(gameState, editingPlanetId);
          commandHistory.recordEditPlanet(planetIdx, config);
          setViewTurn(config.startTurn);
          setGameState(updated);
          setEditingPlanetId(null);
          return true;
        }
        const nextPlanetNumber = gameState.planets.size + 1;
        let adjustedConfig = config;
        if (nextPlanetNumber > STARTING_PLANET_LIMIT) {
          const earliestTurn = getEarliestPlanetStartTurn(
            gameState,
            nextPlanetNumber,
            config.startTurn,
          );
          adjustedConfig =
            earliestTurn !== null && config.startTurn < earliestTurn
              ? { ...config, startTurn: earliestTurn }
              : config;
        }
        const expansionBase = adjustedConfig.expansion ?? {
          method: expansionMethod,
          travelTicks: DEFAULT_TRAVEL_TICKS,
          sourcePlanetIndex: currentPlanetIndex >= 0 ? currentPlanetIndex : undefined,
          departureTurn: planetModalTurn,
        };
        const planned = planPlanetExpansion(
          gameState,
          {
            ...adjustedConfig,
            expansion: expansionBase,
          },
          currentPlanetId,
        );
        adjustedConfig = planned.config;
        const newGameState = addPlanet(gameState, adjustedConfig);

        const newPlanetId = `planet-${newGameState.nextPlanetId - 1}`;
        commandHistory.recordAddPlanet(adjustedConfig);
        // Sync viewTurn to new planet's start turn BEFORE switching
        // This prevents render timing issues with controller.getStateAtTurn()
        setViewTurn(adjustedConfig.startTurn);
        setGameState(switchPlanet(newGameState, newPlanetId));
        setEditingPlanetId(null);
        return true;
      } catch (e) {
        setError((e as Error).message || "Failed to create planet");
        return false;
      }
    },
    [gameState, editingPlanetId, commandHistory, currentPlanetId, expansionMethod, currentPlanetIndex, planetModalTurn],
  );

  // Command handlers
  const [showBuildOverview, setShowBuildOverview] = useState(false);

  // Pending "this change causes problems" decision; Cancel undoes the change.
  const [planCheck, setPlanCheck] = useState<{
    title: string;
    description?: string;
    problems: PlanProblem[];
    actions: PlanCheckAction[];
    onCancel: () => void;
  } | null>(null);

  const syncPlanetFromController = useCallback(
    (turn: number) => {
      const updated = controller?.getStateAtTurn(turn);
      if (!updated) return;
      setGameState((prev) => {
        const planets = new Map(prev.planets);
        const existing = planets.get(prev.currentPlanetId);
        if (existing) planets.set(prev.currentPlanetId, withPlanetMetadata(updated, existing));
        return syncLocalResearchGatesIfStale({ ...prev, planets });
      });
    },
    [controller],
  );

  /** Saves the current plan so the next queue change can be undone. */
  const rememberForUndo = useCallback(
    (label: string) => {
      const start = controller?.getStateAtTurn(planTurn);
      undoStackRef.current.push(
        {
          planetId: currentPlanetId,
          planStart: start ? cloneState(start) : null,
          research: gameState.globalResearch,
          history: commandHistory.checkpoint(),
          viewTurn,
        },
        label,
      );
      bumpUndo();
    },
    [controller, planTurn, currentPlanetId, gameState, commandHistory, viewTurn, bumpUndo],
  );

  const forgetLastUndo = useCallback(() => {
    undoStackRef.current.discardLast();
    bumpUndo();
  }, [bumpUndo]);

  /** Restores the plan, research queue and command history saved before the last change. */
  const handleUndo = useCallback(() => {
    const entry = undoStackRef.current.pop();
    bumpUndo();
    if (!entry) return;
    const { planetId, planStart, research, history, viewTurn: turn } = entry.snapshot;
    const planet = gameState.planets.get(planetId);
    if (planet?.timeline && planStart) new GameController(planet, planet.timeline).restorePlanStart(planStart);
    commandHistory.restore(history);
    setGameState((prev) => {
      const planets = new Map(prev.planets);
      const existing = planets.get(planetId);
      const restored = existing?.timeline?.getStateAtTurn(turn);
      if (existing && restored) planets.set(planetId, withPlanetMetadata(restored, existing));
      return refreshLocalResearchGates({ ...prev, planets, globalResearch: research });
    });
    setViewTurn(turn);
    setPlanCheck(null);
    setCascadeWarnings([]);
    setError(null);
  }, [gameState, commandHistory, bumpUndo]);

  /**
   * Applies a planet queue change, then asks the player before keeping one that adds problems
   * (or, for a new entry that only waits for stock, whether to wait or start now and overspend).
   */
  const runGuarded = useCallback(
    (title: string, apply: () => { entryId: string; laneId: LaneId; isNewEntry?: boolean } | null) => {
      if (!controller) return;
      rememberForUndo(title);
      const guard = beginPlanGuard(controller, planTurn);
      const checkpoint = commandHistory.checkpoint();
      const turnBefore = viewTurn;
      const changed = apply();
      if (!changed) {
        forgetLastUndo();
        return;
      }

      if (syncPlanetResearchGatesInPlace(gameState, currentPlanetId)) {
        syncPlanetFromController(viewTurn);
      }

      const problems = guard.finish({ changedEntryId: changed.isNewEntry ? undefined : changed.entryId });
      const shortfall = changed.isNewEntry
        ? findShortfallChoice(controller, planTurn, changed.laneId, changed.entryId)
        : null;
      if (problems.length === 0 && !shortfall) return;

      const close = () => setPlanCheck(null);
      const undo = () => {
        guard.undo();
        commandHistory.restore(checkpoint);
        forgetLastUndo();
        setCascadeWarnings([]);
        setViewTurn(turnBefore);
        syncPlanetFromController(turnBefore);
        close();
      };
      const startNow = () => {
        controller.setAllowShortfall(planTurn, changed.laneId, changed.entryId, true);
        commandHistory.recordAllowShortfall(Math.max(0, getPlanetIndex(gameState, currentPlanetId)), changed.laneId, changed.entryId);
        syncPlanetFromController(viewTurn);
        close();
      };
      const actions: PlanCheckAction[] = shortfall
        ? [
            { label: shortfall.waitStart === null ? "Keep waiting" : `Wait for resources (starts T${shortfall.waitStart})`, onSelect: close, tone: "primary" },
            { label: `Start now at T${shortfall.forcedStart} (overspends)`, onSelect: startNow, tone: "danger" },
          ]
        : [{ label: "Do it anyway", onSelect: close, tone: "danger" }];
      setPlanCheck({
        title: shortfall ? `${title}: not enough stock yet` : `${title} causes problems`,
        description: shortfall
          ? "Wait until the stock is there, or start now and accept an invalid build (stock goes negative)."
          : "If you keep the change, the problems below are marked in the queue and on the timeline.",
        problems,
        actions,
        onCancel: undo,
      });
    },
    [controller, planTurn, commandHistory, viewTurn, syncPlanetFromController, gameState, currentPlanetId, rememberForUndo, forgetLastUndo],
  );

  const handleQueueItem = useCallback(
    (itemId: string, quantity: number) => {
      setError(null);
      setCascadeWarnings([]);
      if (!currentPlanet || !controller) {
        setError("No planet selected");
        return;
      }

      try {
        const def = defs[itemId];
        if (def?.lane === "research") {
          rememberForUndo(`Adding ${def.name}`);
          const nextState = queueGlobalResearch(gameState, itemId);
          const queuedEntry =
            nextState.globalResearch.lane.pendingQueue[
              nextState.globalResearch.lane.pendingQueue.length - 1
            ];
          if (queuedEntry)
            commandHistory.recordQueueResearch(itemId, queuedEntry.id);
          setGameState(refreshLocalResearchGates(nextState));
          return;
        }

        if (!isPlanetViewAvailable) {
          setError(
            planetUnavailableReason || "Planet is not active at this turn",
          );
          return;
        }

        const researchGate = getLocalResearchGateForItem(
          gameState,
          itemId,
          planTurn,
          defs,
          researchCompletionTurns,
        );
        const missingUnscheduled = researchGate.blockedResearch[0];
        if (missingUnscheduled) {
          setError(
            `Missing research prerequisite: ${defs[missingUnscheduled]?.name || missingUnscheduled}`,
          );
          return;
        }

        runGuarded(`Adding ${def?.name ?? itemId}`, () => {
        const result = controller.queueItem(planTurn, itemId, quantity, {
          completedResearch: researchGate.completedResearch,
          scheduledResearch: researchGate.scheduledResearch,
          blockedResearch: researchGate.blockedResearch,
          minStartTurn: researchGate.minStartTurn,
        });
        if (!result.success || !result.itemId || !def) {
          setError(result.reason || "Cannot queue item");
          return null;
        }

        // Record command for URL encoding (pass entryId so cancel commands can reference it)
        const planetIdx = getPlanetIndex(gameState, currentPlanetId);
        commandHistory.recordQueue(
          planetIdx,
          itemId,
          quantity,
          result.itemId ?? "",
        );

        // Update the planet in game state
        const updatedPlanet = controller.getStateAtTurn(viewTurn);
        if (updatedPlanet) {
          setGameState((prev) => {
            const newPlanets = new Map(prev.planets);
            const existing = newPlanets.get(gameState.currentPlanetId);
            if (existing)
              newPlanets.set(
                gameState.currentPlanetId,
                withPlanetMetadata(updatedPlanet, existing),
              );
            return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
          });
        }

        // AUTO-ADVANCE: Move to the completion turn of the item we just added
        // Shows the turn immediately following the new structure's completion
        if (isAutoJumpEnabled && def && result.itemId) {
          const displayState = controller.getStateAtTurn(planetTimelineEndTurn);
          if (displayState) {
            const laneView = getLaneView(displayState, def.lane);
            const newlyAdded = laneView.entries.find(
              (e) => e.id === result.itemId,
            );
            if (newlyAdded) {
              const endTurn =
                newlyAdded.completionTurn ?? newlyAdded.eta ?? viewTurn;
              setViewTurn(Math.min(endTurn + 1, planetTimelineEndTurn));
            }
          }
        }
        return { entryId: result.itemId, laneId: def.lane, isNewEntry: true };
        });
      } catch (e) {
        console.error("Error in handleQueueItem:", e);
        setError((e as Error).message || "Unknown error");
      }
    },
    [
      currentPlanet,
      currentPlanetId,
      controller,
      defs,
      viewTurn,
      gameState,
      commandHistory,
      isAutoJumpEnabled,
      researchCompletionTurns,
      planetTimelineEndTurn,
      planTurn,
      isPlanetViewAvailable,
      planetUnavailableReason,
      runGuarded,
      rememberForUndo,
    ],
  );

  const handleDemolish = useCallback(
    (structureId: string) => {
      if (!controller || !currentState) return;
      const def = defs[structureId];
      if (!def) return;

      // Register the synthetic demolish def so the engine can look it up for
      // worker reservation, validation, and completion handling.
      const demolishDef = createDemolishDef(structureId, defs);
      rememberForUndo(`Demolishing ${def.name}`);

      controller.injectDef(planTurn, demolishDef);

      // Queue the demolish item (prerequisites: [structureId] keeps it waiting
      // in the queue until the target building actually exists at that point).
      const result = controller.queueItem(planTurn, demolishDef.id, 1);
      if (result.success) {
        setCascadeWarnings([]);
        setGameState((prev) => syncLocalResearchGatesIfStale({ ...prev }));
      } else {
        forgetLastUndo();
        setError(`Cannot queue demolition: ${result.reason ?? 'unknown error'}`);
      }
    },
    [controller, currentState, defs, planTurn, rememberForUndo, forgetLastUndo],
  );

  const recordWaitCodeAttempt = useCallback((waitTurns: number) => {
    setWaitCodeStage((stage) => {
      if (waitTurns === 99) return 1;
      if (waitTurns === 67 && stage === 1) return 2;
      return 0;
    });
  }, []);

  const handleQueueWait = useCallback(
    (
      laneId: "building" | "ship" | "colonist" | "research",
      waitTurns: number,
    ) => {
      setError(null);
      setCascadeWarnings([]);
      if (!currentPlanet || !controller) {
        setError("No planet selected");
        return;
      }

      rememberForUndo(`Adding a ${waitTurns}-turn wait`);
      try {
        if (laneId === "research") {
          setGameState((prev) => {
            const nextState = queueGlobalResearchWait(prev, waitTurns);
            const queuedEntry =
              nextState.globalResearch.lane.pendingQueue[
                nextState.globalResearch.lane.pendingQueue.length - 1
              ];
            if (queuedEntry)
              commandHistory.recordQueueResearchWait(waitTurns, queuedEntry.id);
            return refreshLocalResearchGates(nextState);
          });
          recordWaitCodeAttempt(waitTurns);
          return;
        }

        const result = controller.queueWaitItem(
          planTurn,
          laneId,
          waitTurns,
          false,
        );
        if (!result.success) {
          forgetLastUndo();
          setError(result.reason || "Cannot queue wait item");
          return;
        }

        const planetIdx = getPlanetIndex(gameState, currentPlanetId);
        commandHistory.recordQueueWait(
          Math.max(0, planetIdx),
          laneId,
          waitTurns,
          result.itemId ?? "",
        );
        recordWaitCodeAttempt(waitTurns);

        // Update the planet in game state
        const updatedPlanet = controller.getStateAtTurn(viewTurn);
        if (updatedPlanet) {
          setGameState((prev) => {
            const newPlanets = new Map(prev.planets);
            const existing = newPlanets.get(gameState.currentPlanetId);
            if (existing)
              newPlanets.set(
                gameState.currentPlanetId,
                withPlanetMetadata(updatedPlanet, existing),
              );
            return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
          });
        }
      } catch (e) {
        console.error("Error in handleQueueWait:", e);
        setError((e as Error).message || "Unknown error");
      }
    },
    [
      currentPlanet,
      currentPlanetId,
      controller,
      viewTurn,
      gameState,
      commandHistory,
      planTurn,
      recordWaitCodeAttempt,
      rememberForUndo,
      forgetLastUndo,
    ],
  );

  const handleWaitCodeChoice = useCallback((choice: "awoo" | "aroo") => {
    setWaitCodeCounts((counts) => ({
      ...counts,
      [choice]: counts[choice] + 1,
    }));
    setExtendedViewUnlocked(true);
  }, []);

  // Core execution function to instantly cancel and auto-collapse queues
  const executeCancellation = useCallback(
    (laneId: "building" | "ship" | "colonist" | "research", entry: any) => {
      if (laneId === "research") {
        rememberForUndo(`Removing ${entry.itemName ?? "research"}`);
        commandHistory.recordCancel(0, laneId, entry.id);
        setGameState((prev) =>
          refreshLocalResearchGates(cancelGlobalResearch(prev, entry.id)),
        );
        return;
      }

      // Check if it's the last item before we cancel it
      let wasLastItem = false;
      const maxTurn = planetTimelineEndTurn;
      const preCancelState = controller!.getStateAtTurn(maxTurn);
      if (preCancelState) {
        const laneView = getLaneView(preCancelState, laneId);
        if (
          laneView.entries.length > 0 &&
          laneView.entries[laneView.entries.length - 1].id === entry.id
        ) {
          wasLastItem = true;
        }
      }

      // Cancel the item from the plan (T1 state) — works regardless of timeline position
      const result = controller!.cancelPlannedItem(laneId, entry.id);

      if (!result.success) {
        if (result.reason === "NOT_FOUND") {
          setError(
            "Item cannot be canceled (may be completed or non-existent)",
          );
        } else {
          setError(result.reason || "Cannot cancel item");
        }
        return;
      }

      // Record cancel in command history so URL sharing replays it correctly
      const planetIdx = Array.from(gameState.planets.keys()).indexOf(
        gameState.currentPlanetId,
      );
      commandHistory.recordCancel(Math.max(0, planetIdx), laneId, entry.id);

      // Repack ALL lanes (not just the cancelled lane) so cross-lane dependencies
      // (e.g. a colonist waiting on a building prerequisite) are updated too.
      controller!.repackAllLanes(planTurn);

      // BFS cascade: remove items whose prerequisites include the cancelled item's def ID
      // (and transitively, items that depended on those).
      // This is purely based on the prerequisites graph — NO timing re-checks,
      // which previously caused unrelated items to be incorrectly swept away.
      const newCascadeWarnings: Array<{
        entryId: string;
        laneId: string;
        reason: string;
      }> = [];
      const cancelledDefIds = new Set<string>([entry.itemId]);
      const allLaneIds: Array<"building" | "ship" | "colonist" | "research"> = [
        "building",
        "ship",
        "colonist",
        "research",
      ];

      // Batch all cascade cancels so only one recomputeAll fires at the end.
      // Safe because BFS only reads planTurn state (directly mutated by mutateAtTurn),
      // not future-turn simulated state.
      controller!.withBatch(() => {
        let moreFound = true;
        while (moreFound) {
          moreFound = false;
          const scanState = controller!.getStateAtTurn(planTurn);
          if (!scanState) break;

          for (const scanLaneId of allLaneIds) {
            const entries = getLaneView(scanState, scanLaneId).entries;
            for (const qEntry of entries) {
              // Skip wait items and entries already scheduled for removal
              if (qEntry.isWait || qEntry.isAutoWait) continue;
              const qDef = getDefs()[qEntry.itemId];
              if (!qDef) continue;

              // Only cascade when a cancelled prerequisite is genuinely no longer
              // satisfied (another copy may already exist or remain earlier in the queue).
              const hasMissingCancelledPrereq = qDef.prerequisites?.some(
                (p) => cancelledDefIds.has(p) && !isPrereqSatisfiedInPlan(scanState, scanLaneId, qEntry.id, p),
              );
              if (hasMissingCancelledPrereq) {
                // This entry is now broken — cascade it too
                cancelledDefIds.add(qEntry.itemId);
                newCascadeWarnings.push({
                  entryId: qEntry.id,
                  laneId: scanLaneId,
                  reason: `${qDef.name || qEntry.itemId} — prerequisite removed`,
                });
                controller!.cancelPlannedItem(scanLaneId, qEntry.id);
                moreFound = true; // Another pass needed for transitive dependents
              }
            }
          }
        }
      });

      // Repack once after all cascade removals to close the resulting gaps
      if (newCascadeWarnings.length > 0) {
        controller!.repackAllLanes(planTurn);
      }

      setCascadeWarnings(newCascadeWarnings);

      let newViewTurn = viewTurn;
      if (isAutoJumpEnabled && wasLastItem) {
        const postCancelState = controller!.getStateAtTurn(maxTurn);
        if (postCancelState) {
          const laneView = getLaneView(postCancelState, laneId);
          if (laneView.entries.length > 0) {
            const lastItem = laneView.entries[laneView.entries.length - 1];
            const endTurn = lastItem.completionTurn ?? lastItem.eta ?? 1;
            newViewTurn = Math.min(endTurn + 1, maxTurn);
          } else {
            newViewTurn = currentPlanet?.startTurn ?? 1;
          }
        }
      }

      // Update the planet in game state
      const updatedPlanet = controller!.getStateAtTurn(newViewTurn);
      if (updatedPlanet) {
        setGameState((prev) => {
          const newPlanets = new Map(prev.planets);
          const existing = newPlanets.get(gameState.currentPlanetId);
          if (existing)
            newPlanets.set(
              gameState.currentPlanetId,
              withPlanetMetadata(updatedPlanet, existing),
            );
          return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
        });
      }
    },
    [
      controller,
      viewTurn,
      gameState,
      setGameState,
      commandHistory,
      planTurn,
      planetTimelineEndTurn,
      currentPlanet?.startTurn,
      isAutoJumpEnabled,
      rememberForUndo,
    ],
  );

  const confirmPendingCancellation = useCallback(() => {
    if (!pendingCancellation || !controller) return;

    // Cancel all broken dependencies (most recent future ones first is safest to avoid weird chronological cascading bugs, though GameController handles it robustly)
    const sortedBroken = [...pendingCancellation.brokenDependencies].sort(
      (a, b) => (b.entry.queuedTurn || 0) - (a.entry.queuedTurn || 0),
    );

    const { laneId, entry } = pendingCancellation;
    const cancelAll = () => {
      for (const dep of sortedBroken) {
        controller.cancelPlannedItem(
          dep.laneId as "building" | "ship" | "colonist" | "research",
          dep.entry.id,
        );
      }
      // Finally cancel the root element the user actually clicked
      executeCancellation(laneId, entry);
    };

    // Close modal first so a follow-up plan check can take its place
    setPendingCancellation(null);
    if (laneId === "research") {
      cancelAll();
      return;
    }
    runGuarded(`Removing ${entry.itemName ?? "this entry"}`, () => {
      cancelAll();
      return { entryId: entry.id, laneId };
    });
  }, [pendingCancellation, controller, executeCancellation, runGuarded]);

  const handleCancelItem = useCallback(
    (laneId: "building" | "ship" | "colonist" | "research", entry: any) => {
      setError(null);
      if (laneId === "research") {
        executeCancellation(laneId, entry);
        return;
      }
      if (!controller) {
        setError("No planet selected");
        return;
      }

      try {
        // 1. Dependency Analysis for prerequisites — run against planTurn
        // (where cancelPlannedItem actually mutates the plan) so dependents are
        // detected accurately regardless of where the turn slider sits.
        const state = controller.getStateAtTurn(planTurn);
        if (state) {
          const getLaneEntries = (
            s: any,
            lId: "building" | "ship" | "colonist" | "research",
          ) => getLaneView(s, lId).entries;
          const brokenDependencies = getDependentQueueItems(
            state,
            entry,
            laneId,
            getLaneEntries,
          );

          // If there are broken things down the line, halt and show warning modal
          if (brokenDependencies.length > 0) {
            setPendingCancellation({
              laneId,
              entry,
              brokenDependencies,
            });
            return; // Abort standard cancellation
          }
        }

        // 2. Standard Cancellation Execution
        runGuarded(`Removing ${entry.itemName ?? "this entry"}`, () => {
          executeCancellation(laneId, entry);
          return { entryId: entry.id, laneId };
        });
      } catch (e) {
        setError((e as Error).message || "Unknown error");
      }
    },
    [controller, executeCancellation, planTurn, runGuarded],
  );

  const handleClearLane = useCallback(
    (laneId: LaneId) => {
      setError(null);

      if (laneId === "research") {
        const entries = getGlobalResearchLaneView(
          gameState,
          planetTimelineEndTurn,
        ).entries;
        if (entries.length === 0) return;
        rememberForUndo("Clearing the research lane");

        let nextState = gameState;
        for (const entry of entries) {
          commandHistory.recordCancel(0, "research", entry.id);
          nextState = cancelGlobalResearch(nextState, entry.id);
        }
        setGameState(refreshLocalResearchGates(nextState));
        return;
      }

      if (!controller || !currentPlanet) {
        setError("No planet selected");
        return;
      }
      rememberForUndo(`Clearing the ${LANE_CONFIG[laneId].title.toLowerCase()} lane`);

      const planState =
        controller.getStateAtTurn(planetTimelineEndTurn) ??
        controller.getStateAtTurn(planTurn);
      if (!planState) return;

      const entries = getLaneView(planState, laneId).entries;
      if (entries.length === 0) return;

      const planetIdx = Math.max(0, getPlanetIndex(gameState, currentPlanetId));
      const cancelledDefIds = new Set<string>();
      const newCascadeWarnings: Array<{
        entryId: string;
        laneId: string;
        reason: string;
      }> = [];

      const laneIds: Array<"building" | "ship" | "colonist"> = [
        "building",
        "ship",
        "colonist",
      ];

      // Batch all cancels (initial lane + cascade BFS) — all reads are at planTurn,
      // so future-turn simulation can be deferred until the batch closes.
      controller.withBatch(() => {
        for (const entry of entries) {
          const result = controller.cancelPlannedItem(laneId, entry.id);
          if (!result.success) continue;
          commandHistory.recordCancel(planetIdx, laneId, entry.id);
          if (!entry.isWait && !entry.isAutoWait) {
            cancelledDefIds.add(entry.itemId);
          }
        }

        let moreFound = cancelledDefIds.size > 0;
        while (moreFound) {
          moreFound = false;
          const scanState = controller.getStateAtTurn(planTurn);
          if (!scanState) break;

          for (const scanLaneId of laneIds) {
            const scanEntries = getLaneView(scanState, scanLaneId).entries;
            for (const qEntry of scanEntries) {
              if (qEntry.isWait || qEntry.isAutoWait) continue;
              const qDef = getDefs()[qEntry.itemId];
              if (!qDef) continue;

              const hasMissingCancelledPrereq = qDef.prerequisites?.some(
                (prereq) => cancelledDefIds.has(prereq) && !isPrereqSatisfiedInPlan(scanState, scanLaneId, qEntry.id, prereq),
              );
              if (!hasMissingCancelledPrereq) continue;

              const result = controller.cancelPlannedItem(scanLaneId, qEntry.id);
              if (!result.success) continue;

              commandHistory.recordCancel(planetIdx, scanLaneId, qEntry.id);
              cancelledDefIds.add(qEntry.itemId);
              newCascadeWarnings.push({
                entryId: qEntry.id,
                laneId: scanLaneId,
                reason: `${qDef.name || qEntry.itemId} - prerequisite removed`,
              });
              moreFound = true;
            }
          }
        }
      });

      controller.repackAllLanes(planTurn);
      setCascadeWarnings(newCascadeWarnings);

      const updatedPlanet = controller.getStateAtTurn(viewTurn);
      if (!updatedPlanet) return;

      setGameState((prev) => {
        const newPlanets = new Map(prev.planets);
        const existing = newPlanets.get(prev.currentPlanetId);
        if (existing) {
          newPlanets.set(
            prev.currentPlanetId,
            withPlanetMetadata(updatedPlanet, existing),
          );
        }
        return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
      });
    },
    [
      commandHistory,
      controller,
      currentPlanet,
      currentPlanetId,
      gameState,
      planetTimelineEndTurn,
      planTurn,
      viewTurn,
      rememberForUndo,
    ],
  );

  const handleQuantityChange = useCallback(
    (
      laneId: "building" | "ship" | "colonist" | "research",
      entry: any,
      newQuantity: number,
    ) => {
      setError(null);
      setCascadeWarnings([]);
      if (!controller) {
        setError("No planet selected");
        return;
      }

      if (laneId === "research") return;
      try {
        runGuarded(`Changing ${entry.itemName ?? "the batch"} to ${newQuantity}`, () => {
        // Update quantity preserving position
        const updateResult = controller.updateItemQuantity(
          planTurn,
          laneId,
          entry.id,
          newQuantity,
        );

        if (!updateResult.success) {
          setError(`Failed to update quantity: ${updateResult.reason}`);
          return null;
        }

        // Update the planet in game state
        const updatedPlanet = controller.getStateAtTurn(viewTurn);
        if (updatedPlanet) {
          setGameState((prev) => {
            const newPlanets = new Map(prev.planets);
            const existing = newPlanets.get(gameState.currentPlanetId);
            if (existing)
              newPlanets.set(
                gameState.currentPlanetId,
                withPlanetMetadata(updatedPlanet, existing),
              );
            return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
          });
        }
        return { entryId: entry.id, laneId };
        });
      } catch (e) {
        setError((e as Error).message || "Unknown error");
      }
    },
    [controller, viewTurn, gameState, planTurn, runGuarded],
  );

  const handleReorder = useCallback(
    (
      laneId: "building" | "ship" | "colonist" | "research",
      entryId: string,
      newIndex: number,
    ) => {
      setError(null);
      setCascadeWarnings([]);
      if (laneId === "research") {
        const nextState = reorderGlobalResearch(gameState, entryId, newIndex);
        if (nextState === gameState) {
          setError("Cannot move research before its prerequisites.");
          return;
        }
        rememberForUndo("Reordering research");
        commandHistory.recordReorder(0, laneId, entryId, newIndex);
        setGameState(refreshLocalResearchGates(nextState));
        return;
      }
      if (!controller) {
        setError("No planet selected");
        return;
      }

      try {
        runGuarded("This reorder", () => {
        const result = controller.reorderQueueItem(
          planTurn,
          laneId,
          entryId,
          newIndex,
        );

        if (!result.success) {
          setError(`Cannot reorder: ${result.reason || "unknown error"}`);
          return null;
        }

        // Repack all lanes so moving a prerequisite building also clears stale waits in dependent lanes
        controller.repackAllLanes(planTurn);
        const planetIdx = getPlanetIndex(gameState, currentPlanetId);
        commandHistory.recordReorder(
          Math.max(0, planetIdx),
          laneId,
          entryId,
          newIndex,
        );

        // Update the planet in game state
        const updatedPlanet = controller.getStateAtTurn(viewTurn);
        if (updatedPlanet) {
          setGameState((prev) => {
            const newPlanets = new Map(prev.planets);
            const existing = newPlanets.get(gameState.currentPlanetId);
            if (existing)
              newPlanets.set(
                gameState.currentPlanetId,
                withPlanetMetadata(updatedPlanet, existing),
              );
            return syncLocalResearchGatesIfStale({ ...prev, planets: newPlanets });
          });
        }
        return { entryId, laneId };
        });
      } catch (e) {
        console.error("Error reordering item:", e);
        setError((e as Error).message || "Unknown error");
      }
    },
    [
      controller,
      viewTurn,
      gameState,
      commandHistory,
      planTurn,
      currentPlanetId,
      runGuarded,
      rememberForUndo,
    ],
  );

  const getMaxQuantity = useCallback(
    (
      laneId: "building" | "ship" | "colonist" | "research",
      entry: any,
    ): number => {
      if (!controller) return entry.quantity;
      const state = controller.getStateAtTurn(planetTimelineEndTurn);
      if (!state) return entry.quantity;

      const def = getDefs()[entry.itemId];
      if (!def) return entry.quantity;

      // Binary search for maximum quantity.
      // Cap at 1000 — no ship/colonist batch exceeds this in game data.
      let low = 1;
      let high = 1000;
      let maxValid = entry.quantity;

      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const validation = canQueueItem(entry.itemId, mid);

        if (validation.allowed) {
          maxValid = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      return maxValid;
    },
    [controller, canQueueItem, planetTimelineEndTurn],
  );

  const handleAdvanceTurn = useCallback(() => {
    setError(null);
    if (!controller || !currentPlanet) {
      setError("No planet selected");
      return;
    }

    try {
      controller.nextTurn();
      // Move to the new latest turn
      const newTurn = controller.getCurrentTurn();
      setViewTurn(newTurn);

      // Update the planet in game state with new turn
      const updatedPlanet = controller.getStateAtTurn(newTurn);
      if (updatedPlanet) {
        setGameState((prev) => {
          const newPlanets = new Map(prev.planets);
          const planetToUpdate = newPlanets.get(gameState.currentPlanetId);
          if (planetToUpdate) {
            const merged = withPlanetMetadata(updatedPlanet, planetToUpdate);
            merged.currentTurn = newTurn;
            newPlanets.set(gameState.currentPlanetId, merged);
          }
          return { ...prev, planets: newPlanets };
        });
      }
    } catch (e) {
      setError((e as Error).message || "Unknown error");
    }
  }, [controller, currentPlanet, gameState]);

  // Reset the current planet's queue to its initial starting state
  const handleResetQueue = useCallback(() => {
    setError(null);

    try {
      const resetState = resetToHomeworld(gameState);
      setViewTurn(1);
      setCascadeWarnings([]);
      setEditingPlanetId(null);
      setExportSnapshot(null);
      setShowExportModal(false);

      commandHistory.recordResetAllPlanets();
      undoStackRef.current.clear();
      bumpUndo();
      setGameState(resetState);
    } catch (e) {
      setError((e as Error).message || "Unknown error");
    }
  }, [gameState, commandHistory, bumpUndo]);

  const buildMultiPlanetExportData = useCallback((): MultiPlanetExportData => {
    const planets = Array.from(gameState.planets.values()).map((planet) => {
      const planetController = new GameController(planet, planet.timeline);
      const endTurn = planet.startTurn + planetController.getTotalTurns() - 1;
      const exportState = planetController.getStateAtTurn(endTurn) ?? planet;

      return {
        id: planet.id,
        name: planet.name,
        startTurn: planet.startTurn,
        currentTurn: planet.currentTurn,
        lanes: [
          getLaneView(exportState, "building"),
          getLaneView(exportState, "ship"),
          getLaneView(exportState, "colonist"),
        ],
      };
    });

    return {
      planets,
      researchLane: getGlobalResearchLaneView(gameState, viewTurn),
    };
  }, [gameState, viewTurn]);

  // The build list as the shared-link page shows it, for the image export (name, facts, lanes, link).
  const buildViewImageInput = useCallback(
    (multiPlanetData: MultiPlanetExportData): SharedViewImageInput => {
      const name = shareListName.trim() || activeShareMetadata?.name || "";
      const author = shareAuthor.trim() || activeShareMetadata?.author || undefined;
      const planetList = Array.from(gameState.planets.values());
      const planetIndex = planetList.findIndex((planet) => planet.id === gameState.currentPlanetId);
      let shareUrl: string | undefined;
      if (commandHistory.getCommands().length > 0) {
        const metadata = normaliseShareMetadata({ name: name || "Build list", author, sharedAt: new Date().toISOString() });
        shareUrl = buildCompactShareURL(encodeCompactShareState(gameState, metadata));
      }
      return {
        name,
        author,
        planetLabel: planetList.length > 1 && planetIndex >= 0
          ? `${planetList[planetIndex].name} · P${planetIndex + 1} of ${planetList.length}`
          : undefined,
        facts: buildSharedBuildListSummary({ name, planets: gameState.planets, lanes: enrichedLanes, multiPlanetData })
          .facts.filter((fact) => fact.label !== "Build list"),
        lanes: ALL_LANES.map((laneId) => ({
          laneId,
          title: LANE_CONFIG[laneId].title,
          rows: buildSharedLaneRows(enrichedLanes[laneId], defs, viewTurn),
        })),
        shareUrl,
      };
    },
    [shareListName, shareAuthor, activeShareMetadata, gameState, commandHistory, enrichedLanes, defs, viewTurn],
  );

  const openExportModal = useCallback(
    () => {
      const multiPlanetData = buildMultiPlanetExportData();
      setExportSnapshot({
        buildingLane: enrichedBuildingLane || {
          laneId: "building" as const,
          entries: [],
        },
        shipLane: enrichedShipLane || { laneId: "ship" as const, entries: [] },
        colonistLane: enrichedColonistLane || {
          laneId: "colonist" as const,
          entries: [],
        },
        researchLane: enrichedResearchLane || {
          laneId: "research" as const,
          entries: [],
        },
        currentTurn: viewTurn,
        multiPlanetData,
        viewImage: buildViewImageInput(multiPlanetData),
      });
      setShowExportModal(true);
    },
    [
      enrichedBuildingLane,
      enrichedShipLane,
      enrichedColonistLane,
      enrichedResearchLane,
      viewTurn,
      buildMultiPlanetExportData,
      buildViewImageInput,
    ],
  );

  // Rebuilt only when the underlying game state or view turn changes — the
  // shared preview previously re-ran this on every render.
  const multiPlanetExportData = useMemo(
    () => buildMultiPlanetExportData(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameState, viewTurn],
  );

  // Snapshot the current encoded state for the saves modal — encapsulates the
  // same encode-once-then-summarise pattern used by the auto-save effect.
  const getCurrentSnapshot = useCallback(() => {
    try {
      const planetConfigs = extractPlanetConfigs(gameState);
      const commands = commandHistory.getCommands();
      if (commands.length === 0) return null;
      const encoded = encodeGameState(
        planetConfigs,
        commands,
        activeShareMetadata,
      );
      const summary = buildSaveSummary(encoded);
      return { encoded, summary };
    } catch {
      return null;
    }
  }, [gameState, commandHistory, activeShareMetadata]);

  const buildCurrentShareURL = useCallback(
    (metadata?: ShareMetadata | null) => {
      const commands = commandHistory.getCommands();
      if (commands.length === 0) return null;

      const encoded = encodeCompactShareState(
        gameState,
        metadata ?? activeShareMetadata,
      );
      lastAppliedShareRef.current = encoded;
      const url = buildCompactShareURL(encoded);
      if (typeof window !== "undefined") {
        try {
          window.history.replaceState(window.history.state, "", url);
        } catch {
          // Keep sharing functional even if history replacement fails.
        }
      }
      return {
        commandCount: commands.length,
        url,
      };
    },
    [gameState, commandHistory, activeShareMetadata],
  );

  const buildCurrentDebugURL = useCallback(
    (metadata?: ShareMetadata | null) => {
      const planetConfigs = extractPlanetConfigs(gameState);
      const commands = commandHistory.getCommands();
      if (commands.length === 0) return null;

      const encoded = encodeGameState(
        planetConfigs,
        commands,
        metadata ?? activeShareMetadata,
      );
      saveEncodedStateToURL(encoded);
      lastAppliedShareRef.current = encoded;
      return {
        commandCount: commands.length,
        url: buildShareURL(encoded),
      };
    },
    [gameState, commandHistory, activeShareMetadata],
  );

  const getShareMetadataForCurrentBuild = useCallback(() => {
    const fallbackName = activeShareMetadata?.name || "Build list";
    return normaliseShareMetadata({
      name: shareListName.trim() || fallbackName,
      author: shareAuthor.trim() || undefined,
      sharedAt: new Date().toISOString(),
    });
  }, [activeShareMetadata, shareAuthor, shareListName]);

  // Restore a save: push the encoded state into the URL hash and reload so the
  // existing hash-based bootstrap rebuilds command history from scratch.
  // Reload (vs trying to splice state in-place) avoids any stale closures and
  // keeps the restore path identical to the share-link flow.
  const handleRestoreSave = useCallback(
    (encoded: string, label: string, options?: RestoreOptions) => {
      if (typeof window === "undefined") return;
      try {
        prepareRestoreForReload({
          encoded,
          shared: options?.shared === true,
          autosaveTimerRef,
          restoreInProgressRef,
          lastAppliedShareRef,
        });
        setToast(`Loading "${label}"…`);
        // Reload so loadStateFromURL runs cleanly on next mount.
        setTimeout(() => window.location.reload(), 200);
      } catch (e) {
        restoreInProgressRef.current = false;
        setError(`Failed to restore: ${(e as Error).message}`);
      }
    },
    [],
  );

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  };

  const handleCopyShareLink = async () => {
    const metadata = getShareMetadataForCurrentBuild();
    if (!metadata) return;

    const share = buildCurrentShareURL(metadata);
    if (!share) {
      showToast("No queued plan to share yet");
      return;
    }
    const { commandCount: cmds, url } = share;
    const copied = await copyTextToClipboard(url);
    if (!copied) {
      showToast("Could not copy — clipboard unavailable");
      return;
    }
    try {
      if (shareAuthor.trim()) {
        window.localStorage.setItem(SHARE_AUTHOR_STORAGE_KEY, shareAuthor.trim());
      }
    } catch {
      /* ignore */
    }
    showToast(`Link copied — "${metadata.name}" by ${metadata.author}, ${cmds} command${cmds === 1 ? "" : "s"}`);
  };

  const handleCopyDebugState = async () => {
    const share = buildCurrentDebugURL(activeShareMetadata);
    if (!share) {
      alert("No state to copy yet.");
      return;
    }
    const copied = await copyTextToClipboard(share.url);
    if (copied) {
      showToast("Debug URL copied to clipboard");
    } else {
      window.prompt("Copy debug URL", share.url);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-void text-ink">
      <div className="emission-glow" aria-hidden="true" />

      {/* BL loading indicator — shown while replayCommands is running on a shared link */}
      {isMounted && isReplaying && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-void/85" role="status">
          <p className="text-lg font-semibold text-ink">Loading build list…</p>
        </div>
      )}

      <div className="relative z-10 flex flex-1 flex-col">
        <header className="border-b border-filament/70">
          <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-x-6 gap-y-3 px-4 pt-4 md:px-6">
            <h1 className="flex items-center gap-2.5 font-display text-lg font-extrabold uppercase tracking-[0.08em] text-ink md:text-xl">
              <span aria-hidden="true" className="h-2.5 w-2.5 rotate-45 bg-halpha shadow-[0_0_12px_rgba(242,80,140,0.8)]" />
              <a href={INFINITE_CONFLICT_URL} target="_blank" rel="noopener noreferrer" className="rounded-sm hover:text-halpha-soft">
                Infinite Conflict Simulator
              </a>
            </h1>
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="btn btn-primary flex-1 sm:flex-none"
                title="Copy a share link that opens this build list"
              >
                <Link2 aria-hidden="true" />
                Copy share link
              </button>
              <button
                type="button"
                onClick={() => setShowSavesModal(true)}
                className="btn btn-secondary flex-1 sm:flex-none"
                title="Save, load, and import plans (stored on this device)"
              >
                <Save aria-hidden="true" />
                Saves
              </button>
              <button
                type="button"
                onClick={() => openExportModal()}
                className="btn btn-secondary flex-1 sm:flex-none"
                title="Export build list"
              >
                <Upload aria-hidden="true" />
                Export
              </button>
            </div>
          </div>

          <div className="mx-auto grid max-w-[1800px] gap-3 px-4 py-3 md:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-end">
            <BuildListSelector onRestore={handleRestoreSave} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block min-w-0">
                <span className="eyebrow mb-1 block">List name</span>
                <input
                  type="text"
                  value={shareListName}
                  onChange={(e) => setShareListName(e.target.value)}
                  placeholder="Build list"
                  className="field"
                />
              </label>
              <label className="block min-w-0">
                <span className="eyebrow mb-1 block">Author</span>
                <input
                  type="text"
                  value={shareAuthor}
                  onChange={(e) => setShareAuthor(e.target.value)}
                  placeholder="Commander"
                  className="field"
                />
              </label>
            </div>
          </div>
        </header>

        {activeShareMetadata && isSharedBuildPreviewOpen ? (
          <SharedBuildListView
            name={activeShareMetadata.name}
            author={activeShareMetadata.author}
            planets={gameState.planets}
            currentPlanetId={gameState.currentPlanetId}
            currentTurn={viewTurn}
            lanes={enrichedLanes}
            cargoTransfers={currentPlanetTransfers}
            multiPlanetData={multiPlanetExportData}
            defs={defs}
            onPlanetSelect={handlePlanetSwitch}
            onExit={() => {
              resetToCleanState("Shared build list closed");
              setMobileView("queue");
            }}
            onEdit={() => {
              setSharedBuildPreviewOpen(false);
              setMobileView("queue");
            }}
          />
        ) : (
          <div className="mx-auto w-full max-w-[1800px] flex-1 px-4 md:px-6">
            {/* Planet bar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
              <PlanetTabs
                planets={gameState.planets}
                currentPlanetId={gameState.currentPlanetId}
                onPlanetSwitch={handlePlanetSwitch}
                onEditPlanet={handleEditPlanet}
                maxPlanets={effectivePlanetLimit}
              />
              <div className="ml-auto flex items-center gap-4">
                <div className="flex items-baseline gap-2" title="Score across all planets at the viewed turn">
                  <span className="eyebrow">Score</span>
                  <span className="text-lg font-semibold text-ink">{formatScore(globalScore)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingConfirm({ kind: "reset" })}
                  className="btn btn-danger btn-sm"
                  title="Start over: remove every colony, queue and research, back to a fresh homeworld at T1"
                >
                  <RotateCcw aria-hidden="true" className="h-3.5! w-3.5!" />
                  Reset plan
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {activeShareMetadata && (
                <div className="callout border-l-oiii flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                  <span className="eyebrow text-oiii">Shared list</span>
                  <span className="font-semibold text-ink">{activeShareMetadata.name}</span>
                  <span className="text-ink-2">by {activeShareMetadata.author}</span>
                  <span className="text-ink-3 sm:ml-auto">Opened from a shared link; save it as yours from Saves → Shared.</span>
                </div>
              )}
            </div>

            {/* Turn deck — sticky from tablet up so the viewed turn stays in reach while scrolling */}
            <div className="z-30 -mx-4 bg-void/95 px-4 py-2 backdrop-blur-sm md:sticky md:top-0 md:-mx-6 md:px-6">
              <HorizontalTimeline
                currentTurn={viewTurn}
                totalTurns={timelineMaxTurn}
                onTurnChange={setViewTurn}
                firstEmptyTurns={firstEmptyTurns}
                currentBuilds={currentBuilds}
                laneSpans={laneSpans}
                isAutoJumpEnabled={isAutoJumpEnabled}
                onAutoJumpToggle={setIsAutoJumpEnabled}
                problemMarkers={problemMarkers}
              />
            </div>

            {/* Economy at the viewed turn */}
            <div className="mt-3">
              {summary ? (
                <PlanetDashboard
                  summary={summary}
                  defs={defs}
                  turnsToHousingCap={currentState ? getTurnsUntilHousingCap(currentState, viewTurn) : null}
                  stocksEstimated={currentState?.activationUsedProjectedProduction === true}
                  onDemolish={handleDemolish}
                  demolishableIds={demolishableIds}
                  onColonize={handleColonizeFromStockpile}
                  onInvade={handleInvadeFromStockpile}
                  onTransport={handleOpenTransport}
                  addPlanetBlockReason={addPlanetBlockReason}
                  canTransport={gameState.planets.size >= 2}
                  transfers={currentPlanetTransfers}
                  onCancelTransfer={handleCancelTransfer}
                  onTurnClick={setViewTurn}
                />
              ) : (
                <div className="callout border-l-caution items-center justify-between gap-4 max-md:flex-col max-md:items-start">
                  <div>
                    <h2 className="font-semibold text-ink">Planet not active at this turn</h2>
                    <p className="mt-0.5 text-ink-2">
                      {planetUnavailableReason || `No planet state is available for T${viewTurn}.`}
                    </p>
                  </div>
                  {currentPlanet && (
                    <button type="button" onClick={() => setViewTurn(currentPlanet.startTurn)} className="btn btn-primary">
                      Go to T{currentPlanet.startTurn}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Workbench — one lane switcher drives both the catalog and the queue */}
            <main className="pb-10 pt-6">
              {!isPlanetViewAvailable ? (
                <>
                  <WarningsPanel warnings={allWarnings} className="mb-3 w-full" />
                  <section className="panel p-6">
                    <h2 className="panel-title mb-2">Queue unavailable</h2>
                    <p className="text-sm text-ink-2">
                      Move to a turn where this planet exists before adding planet-local queue items. Planet tabs, turn
                      navigation, and global research remain available.
                    </p>
                  </section>
                </>
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center gap-2 md:flex-nowrap">
                    <div className="seg grid w-full grid-cols-2 md:hidden" role="group" aria-label="Panel">
                      <button type="button" onClick={() => setMobileView("build")} aria-pressed={mobileView === "build"} className="seg-item">
                        <ListPlus aria-hidden="true" />
                        Build
                      </button>
                      <button type="button" onClick={() => setMobileView("queue")} aria-pressed={mobileView === "queue"} className="seg-item">
                        <ListOrdered aria-hidden="true" />
                        Queue
                        {totalQueuedItems > 0 && <span className="text-xs text-ink-3">({totalQueuedItems})</span>}
                      </button>
                    </div>
                    <LaneTabs
                      activeTab={activeTab}
                      onTabChange={setActiveTab}
                      counts={{ cargo: currentPlanetTransfers.length }}
                      className="w-full shrink-0 md:w-auto"
                    />
                    {/* Warnings (engine + cascade-removal notices) live in this row's free space so they never shift the page */}
                    <WarningsPanel warnings={allWarnings} className="w-full md:ml-2 md:w-auto md:flex-1" />
                    <button type="button" onClick={() => setShowBuildOverview(true)} className="btn btn-secondary w-full shrink-0 md:w-auto">
                      <ListTree aria-hidden="true" />
                      View entire build list
                    </button>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2 md:items-start">
                    <div className={`min-w-0 ${mobileView === "build" ? "block" : "hidden md:block"}`}>
                      {activeTab === "cargo" ? (
                        <CargoCatalogPanel
                          ships={summary?.ships ?? {}}
                          defs={defs}
                          currentTurn={viewTurn}
                          canTransport={gameState.planets.size >= 2}
                          onTransport={handleOpenTransport}
                        />
                      ) : (
                        <TabbedItemGrid
                          availableItems={availableItems}
                          onQueueItem={handleQueueItem}
                          onQueueWait={handleQueueWait}
                          canQueueItem={canQueueItem}
                          activeTab={activeTab}
                        />
                      )}
                    </div>

                    <div className={`min-w-0 ${mobileView === "queue" ? "block" : "hidden md:block"}`} data-export-target="planet-queue">
                      {activeTab === "cargo" ? (
                        <CargoQueuePanel
                          transfers={currentPlanetTransfers}
                          currentTurn={viewTurn}
                          onTurnClick={setViewTurn}
                          onCancelTransfer={handleCancelTransfer}
                        />
                      ) : (
                        <TabbedLaneDisplay
                          buildingLane={enrichedBuildingLane}
                          shipLane={enrichedShipLane}
                          colonistLane={enrichedColonistLane}
                          researchLane={enrichedResearchLane}
                          currentTurn={viewTurn}
                          onCancel={handleCancelItem}
                          onQuantityChange={handleQuantityChange}
                          getMaxQuantity={getMaxQuantity}
                          onReorder={handleReorder}
                          onClearLane={(laneId) => setPendingConfirm({ kind: "clear", laneId })}
                          disabled={false}
                          defs={defs}
                          activeTab={activeTab}
                          onTurnClick={setViewTurn}
                          maxTurn={timelineMaxTurn}
                          onDropGridItem={handleQueueItem}
                          reorderPlan={reorderPlan}
                          onUndo={handleUndo}
                          undoLabel={undoLabel}
                        />
                      )}
                    </div>
                  </div>
                </>
              )}
            </main>
          </div>
        )}

        <footer className="mt-auto border-t border-filament/70">
          <div className="mx-auto flex max-w-[1800px] items-center justify-between gap-4 px-4 py-4 text-xs text-ink-3 md:px-6">
            <span>v{APP_VERSION}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleCopyDebugState}
              title="Copy URL with full command history to clipboard for bug reporting"
            >
              <Bug aria-hidden="true" className="h-3.5! w-3.5!" />
              Copy debug state
            </button>
          </div>
        </footer>
      </div>

      {pendingConfirm?.kind === "reset" && (
        <ConfirmDialog
          title="Reset plan?"
          description="This removes every colony, queued item and research, and starts again from a fresh homeworld at T1."
          confirmLabel="Reset plan"
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => {
            setPendingConfirm(null);
            handleResetQueue();
          }}
        >
          <p className="text-sm text-ink-2">The current plan stays in Saves → History if you want it back.</p>
        </ConfirmDialog>
      )}

      {pendingConfirm?.kind === "clear" && (
        <ConfirmDialog
          title={`Clear the ${LANE_CONFIG[pendingConfirm.laneId].title.toLowerCase()} lane?`}
          description={`Every entry in the ${LANE_CONFIG[pendingConfirm.laneId].title.toLowerCase()} lane of this ${pendingConfirm.laneId === "research" ? "plan" : "planet"} will be removed.`}
          confirmLabel="Clear lane"
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => {
            const { laneId } = pendingConfirm;
            setPendingConfirm(null);
            handleClearLane(laneId);
          }}
        />
      )}

      {/* Dependency warning — cancelling an item other queue entries rely on */}
      {pendingCancellation && (
        <DependencyWarningModal
          onConfirm={confirmPendingCancellation}
          onCancel={() => setPendingCancellation(null)}
          cancelledItemName={pendingCancellation.entry.itemName}
          brokenDependencies={pendingCancellation.brokenDependencies.map((d) => d.entry)}
        />
      )}

      {/* Whole build list of the current planet, lanes side by side */}
      {showBuildOverview && (
        <BuildListOverviewModal
          planetName={currentPlanet?.name ?? "Planet"}
          lanes={{
            building: enrichedBuildingLane?.entries ?? [],
            ship: enrichedShipLane?.entries ?? [],
            colonist: enrichedColonistLane?.entries ?? [],
            research: enrichedResearchLane?.entries ?? [],
          }}
          cargoTransfers={currentPlanetTransfers}
          problems={planProblems}
          nameOf={nameOfItem}
          statsAt={overviewStatsAt}
          onJumpToTurn={(turn) => {
            setViewTurn(turn);
            setShowBuildOverview(false);
          }}
          onClose={() => setShowBuildOverview(false)}
        />
      )}

      {/* Plan check — a queue change would leave the plan invalid */}
      {planCheck && (
        <PlanCheckDialog
          title={planCheck.title}
          description={planCheck.description}
          problems={planCheck.problems}
          nameOf={(id) => defs[id]?.name ?? id}
          actions={planCheck.actions}
          onCancel={planCheck.onCancel}
        />
      )}

      {/* Export Modal - TICKET-5 */}
      {showExportModal && exportSnapshot && (
        <ExportModal
          isOpen={true}
          onClose={() => {
            setShowExportModal(false);
            setExportSnapshot(null);
          }}
          buildingLane={exportSnapshot.buildingLane}
          shipLane={exportSnapshot.shipLane}
          colonistLane={exportSnapshot.colonistLane}
          researchLane={exportSnapshot.researchLane}
          currentTurn={exportSnapshot.currentTurn}
          multiPlanetData={exportSnapshot.multiPlanetData}
          viewImage={exportSnapshot.viewImage}
        />
      )}

      {/* Planet Actions Modal — Modify or Delete an existing planet */}
      {(() => {
        const planet = planetActionsId ? gameState.planets.get(planetActionsId) : null;
        const planetKeys = Array.from(gameState.planets.keys());
        const idx = planetActionsId ? planetKeys.indexOf(planetActionsId) : -1;
        return planet ? (
          <PlanetActionsModal
            isOpen={true}
            planetName={planet.name}
            planetLabel={`P${idx + 1}`}
            blockReason={canRemovePlanet(gameState, planet.id)}
            expansionMethod={planet.expansion?.method}
            onModify={() => handleOpenModifyPlanet(planet.id)}
            onDelete={() => handleDeletePlanet(planet.id)}
            onClose={() => setPlanetActionsId(null)}
          />
        ) : null;
      })()}

      {/* Add Planet Modal */}
      <AddPlanetModal
        isOpen={showAddPlanetModal}
        onClose={() => {
          setShowAddPlanetModal(false);
          setEditingPlanetId(null);
        }}
        onAddPlanet={handleCreatePlanet}
        currentTurn={planetModalTurn}
        mode={editingPlanetId ? "edit" : "add"}
        initialConfig={editingPlanetConfig}
        expansionMethod={expansionMethod}
        launchSource={editingPlanetId ? undefined : currentLaunchSource}
      />

      {/* Transport Modal — Load and unload Freighter / Merchant / Trader cargo */}
      {transportShipId && currentTransportSource && transportDestinations.length > 0 && (
        <TransportModal
          isOpen={true}
          onClose={() => setTransportShipId(null)}
          onSubmit={handleCreateTransfer}
          shipId={transportShipId}
          shipName={defs[transportShipId]?.name ?? transportShipId}
          source={currentTransportSource}
          destinations={transportDestinations}
        />
      )}

      {/* Saves Modal — IndexedDB-backed named saves, auto-save history, and JSON import */}
      <SavesModal
        isOpen={showSavesModal}
        onClose={() => setShowSavesModal(false)}
        getCurrentSnapshot={getCurrentSnapshot}
        onRestore={handleRestoreSave}
      />

      {/* Easter egg: the wait-code sequence unlocks the extended planning range */}
      {showWaitCodeModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wait-code-title">
          <div className="modal wait-code-shell max-w-md overflow-hidden p-6 text-center">
            <div className="wait-code-spark wait-code-spark-a" />
            <div className="wait-code-spark wait-code-spark-b" />
            <div className="wait-code-spark wait-code-spark-c" />

            <div className="relative z-10">
              <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-panel border border-filament bg-veil font-display text-2xl font-extrabold text-halpha-soft">
                123
              </div>
              <h2 id="wait-code-title" className="modal-title mb-2 text-2xl">
                Signal found
              </h2>
              <p className="mx-auto mb-5 max-w-xs text-sm text-ink-2">
                Pick a response. The extended planning range is available after either signal is sent.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleWaitCodeChoice("awoo")}
                  className="wait-code-button rounded-panel border border-halpha/40 bg-halpha/10 px-4 py-4 text-lg font-bold text-ink transition-colors hover:bg-halpha/20"
                >
                  <span>awoo!</span>
                  <span className="mt-1 block text-sm text-halpha-soft">{waitCodeCounts.awoo}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleWaitCodeChoice("aroo")}
                  className="wait-code-button rounded-panel border border-oiii/40 bg-oiii/10 px-4 py-4 text-lg font-bold text-ink transition-colors hover:bg-oiii/20"
                >
                  <span>aroo!</span>
                  <span className="mt-1 block text-sm text-oiii">{waitCodeCounts.aroo}</span>
                </button>
              </div>

              {extendedViewUnlocked && (
                <div className="callout mt-5 border-l-res-food justify-center font-semibold">
                  Planning range extended to T{EXTENDED_VIEW_TURNS}.
                </div>
              )}

              <button type="button" onClick={() => setShowWaitCodeModal(false)} className="btn btn-ghost btn-sm mt-4">
                Continue planning
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transient toast — shown after copy-link, etc. */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-6 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-ctl border border-filament bg-veil-hi px-4 py-3 text-sm font-medium text-ink shadow-[0_12px_32px_rgba(0,0,0,0.5),inset_2px_0_0_#F2508C]"
        >
          {toast}
        </div>
      )}

      {replayNotice && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 z-50 flex w-[min(42rem,92vw)] -translate-x-1/2 items-start gap-3 rounded-ctl border border-caution/60 bg-veil-hi px-4 py-3 text-sm text-ink shadow-[0_12px_32px_rgba(0,0,0,0.5),inset_2px_0_0_#F5B544]"
        >
          <span aria-hidden="true" className="font-bold text-caution">!</span>
          <p className="flex-1">{replayNotice}</p>
          <button
            type="button"
            onClick={() => setReplayNotice(null)}
            className="shrink-0 rounded-ctl px-2 py-0.5 text-ink-2 hover:text-ink"
            aria-label="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
