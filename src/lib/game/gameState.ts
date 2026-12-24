/**
 * Multi-planet game state management
 */

import { PlanetState, LaneState, ItemDefinition, LaneId, WorkItem } from '../sim/engine/types';
import { setDefsCatalog, getDefs } from '../sim/engine/defsRegistry';
import { createStandardStart, createInitialState } from '../sim/defs/seed';
import { loadGameData } from '../sim/defs/adapter';
import { STARTING_PLANET_LIMIT, STARTING_RESEARCH_POINTS } from '../sim/rules/constants';
import gameDataJson from './game_data.json';
import { Timeline, type TimelineTurnEvent } from './state';
import { getPlanetLimitAtTurn, getResearchCompletionTurns } from './globalResearch';
import { tryActivateNext } from '../sim/engine/lanes';
import {
  STARTER_PACKAGE,
  STARTING_STRUCTURE_IDS,
  type PlanetStartingSettings,
  normalizePlanetStarting,
} from '../constants/planet';
import {
  DEFAULT_EXPANSION_TRAVEL_CHOICE,
  DEFAULT_TRAVEL_TICKS,
  MIN_TRAVEL_TICKS,
  type ExpansionTravelChoice,
  getExpansionTravelTime,
} from '../constants/travel';
import {
  TRANSPORT_CARGO_KEYS,
  type TransportCargo,
  type TransportShipId,
  getTransportCapacity,
  isTransportShipId,
  normalizeTransportCargo,
} from '../constants/transport';

// ============================================================================
// Types
// ============================================================================

export type ExpansionMethod = 'outpost' | 'invasion';

export interface PlanetExpansionConfig {
  method?: ExpansionMethod;
  travelChoice?: ExpansionTravelChoice;
  travelTicks?: number;
  sourcePlanetIndex?: number;
  departureTurn?: number;
  soldierCost?: number;
}

export interface PlanetTransferInput {
  sourcePlanetIndex: number;
  destPlanetIndex: number;
  shipId: TransportShipId;
  shipCount: number;
  departureTurn: number;
  travelTicks: number;
  cargo: TransportCargo;
}

export interface PlanetTransfer extends PlanetTransferInput {
  id: string;
}

export interface PlanetConfig {
  name: string;
  startTurn: number;
  abundance: {
    metal: number;
    mineral: number;
    food: number;
    energy: number;
    research_points: number;
  };
  space: {
    groundCap: number;
    orbitalCap: number;
  };
  starting?: PlanetStartingSettings;
  expansion?: PlanetExpansionConfig;
}

export interface GameState {
  planets: Map<string, ExtendedPlanetState>;
  currentPlanetId: string;
  globalResearch: {
    stock: number;
    lane: LaneState;
    completed: string[];
  };
  transfers: PlanetTransfer[];
  nextPlanetId: number;
  nextTransferId: number;
  maxPlanets: number;
}

// Extended PlanetState with additional fields
export interface ExtendedPlanetState extends PlanetState {
  id: string;
  name: string;
  startTurn: number;
  expansion?: PlanetExpansionConfig;
  timeline?: Timeline;  // Each planet has its own timeline
}

// Load definitions once and install them as the engine-wide catalog
const itemDefinitions: Record<string, ItemDefinition> = loadGameData(gameDataJson as any);
setDefsCatalog(itemDefinitions);
const PLANET_LANES: LaneId[] = ['building', 'ship', 'colonist', 'research'];
const BASE_PLANET_LIMIT = STARTING_PLANET_LIMIT;
const OUTPOST_SHIP_ID = 'outpost_ship';
const INVASION_SHIP_ID = 'invasion_ship';
// The starter outpost ship on HW is intended for the first colonisation mission
// (see createStandardStart in seed.ts). Reserving it blocked that use case and
// forced expansion to wait for a constructed ship, so no ships are held back.
const RESERVED_OUTPOST_SHIPS = 0;

function getReservedOutpostShipCount(_planet: ExtendedPlanetState): number {
  return RESERVED_OUTPOST_SHIPS;
}

export interface LocalResearchGateOptions {
  completedResearch: string[];
  scheduledResearch: string[];
  blockedResearch: string[];
  minStartTurn?: number;
}

export function createInitialGlobalResearchState(): GameState['globalResearch'] {
  return {
    stock: STARTING_RESEARCH_POINTS,
    lane: {
      pendingQueue: [],
      active: null,
      completionHistory: [],
      maxQueueDepth: 9999,
    },
    completed: [],
  };
}

function createStarterConfig(config: PlanetConfig) {
  const starting = normalizePlanetStarting(config.starting);
  const structures: Record<string, number> = { outpost: 1 };

  for (const structureId of STARTING_STRUCTURE_IDS) {
    const count = starting.structures[structureId];
    if (count > 0) {
      structures[structureId] = count;
    }
  }

  return {
    stocks: {
      metal: STARTER_PACKAGE.METAL,
      mineral: STARTER_PACKAGE.MINERAL,
      food: STARTER_PACKAGE.FOOD,
      energy: STARTER_PACKAGE.ENERGY,
    },
    abundance: {
      metal: config.abundance.metal,
      mineral: config.abundance.mineral,
      food: config.abundance.food,
      energy: config.abundance.energy,
    },
    population: {
      workersTotal: starting.workersTotal,
      soldiers: 0,
      scientists: 0,
    },
    space: {
      groundCap: config.space.groundCap,
      orbitalCap: config.space.orbitalCap,
    },
    structures,
  };
}

function getCompletedResearchAtTurnFromPlan(
  gameState: GameState,
  completionTurns: Map<string, number>,
  turn: number
): string[] {
  return Array.from(new Set([
    ...(gameState.globalResearch.completed || []),
    ...Array.from(completionTurns.entries())
      .filter(([, completionTurn]) => completionTurn <= turn)
      .map(([id]) => id),
  ]));
}

function getResearchPrereqs(
  def: ItemDefinition | undefined,
  defs: Record<string, ItemDefinition>
): string[] {
  return (def?.prerequisites || []).filter((id) => defs[id]?.lane === 'research');
}

function getLocalResearchGateForItemWithPlan(
  gameState: GameState,
  itemId: string,
  atTurn: number,
  defs: Record<string, ItemDefinition>,
  completionTurns: Map<string, number>
): LocalResearchGateOptions {
  const completedResearch = getCompletedResearchAtTurnFromPlan(gameState, completionTurns, atTurn);
  const completedSet = new Set(completedResearch);
  const researchPrereqs = getResearchPrereqs(defs[itemId], defs);
  const scheduledResearch: string[] = [];
  const blockedResearch: string[] = [];
  let minStartTurn: number | undefined;

  for (const prereqId of researchPrereqs) {
    if (completedSet.has(prereqId)) continue;

    const completionTurn = completionTurns.get(prereqId);
    if (completionTurn !== undefined) {
      scheduledResearch.push(prereqId);
      minStartTurn = Math.max(minStartTurn ?? atTurn, completionTurn);
    } else {
      blockedResearch.push(prereqId);
    }
  }

  return {
    completedResearch,
    scheduledResearch,
    blockedResearch,
    minStartTurn,
  };
}

export function getLocalResearchGateForItem(
  gameState: GameState,
  itemId: string,
  atTurn: number,
  defs: Record<string, ItemDefinition> = itemDefinitions,
  completionTurns: Map<string, number> = getResearchCompletionTurns(gameState)
): LocalResearchGateOptions {
  return getLocalResearchGateForItemWithPlan(
    gameState,
    itemId,
    atTurn,
    defs,
    completionTurns
  );
}

function refreshWorkItemResearchGate(
  gameState: GameState,
  item: WorkItem,
  startTurn: number,
  defs: Record<string, ItemDefinition>,
  completionTurns: Map<string, number>
): WorkItem {
  if (item.isWait || item.itemId === '__wait__') {
    return {
      ...item,
      minStartTurn: undefined,
      scheduledResearch: undefined,
      blockedResearch: undefined,
    };
  }

  if (getResearchPrereqs(defs[item.itemId], defs).length === 0) {
    return {
      ...item,
      minStartTurn: undefined,
      scheduledResearch: undefined,
      blockedResearch: undefined,
    };
  }

  const gate = getLocalResearchGateForItemWithPlan(
    gameState,
    item.itemId,
    startTurn,
    defs,
    completionTurns
  );

  return {
    ...item,
    minStartTurn: gate.scheduledResearch.length > 0 ? gate.minStartTurn : undefined,
    scheduledResearch: gate.scheduledResearch.length > 0 ? gate.scheduledResearch : undefined,
    blockedResearch: gate.blockedResearch.length > 0 ? gate.blockedResearch : undefined,
  };
}

function refreshLanePlansResearchGates(
  gameState: GameState,
  lanePlans: Record<LaneId, WorkItem[]>,
  startTurn: number,
  defs: Record<string, ItemDefinition>,
  completionTurns: Map<string, number>
): Record<LaneId, WorkItem[]> {
  return PLANET_LANES.reduce((plans, laneId) => {
    plans[laneId] = lanePlans[laneId].map((item) =>
      refreshWorkItemResearchGate(gameState, item, startTurn, defs, completionTurns)
    );
    return plans;
  }, {} as Record<LaneId, WorkItem[]>);
}

function getPlanetConfigFromInitialState(planet: ExtendedPlanetState): PlanetConfig {
  const initialState = planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
  return {
    name: planet.name,
    startTurn: planet.startTurn,
    abundance: {
      metal: initialState.abundance.metal,
      mineral: initialState.abundance.mineral,
      food: initialState.abundance.food,
      energy: initialState.abundance.energy,
      research_points: initialState.abundance.research_points,
    },
    space: {
      groundCap: initialState.space.groundCap,
      orbitalCap: initialState.space.orbitalCap,
    },
    starting: {
      workersTotal: initialState.population.workersTotal,
      structures: STARTING_STRUCTURE_IDS.reduce((structures, structureId) => {
        structures[structureId] = initialState.completedCounts[structureId] ?? 0;
        return structures;
      }, {} as PlanetStartingSettings['structures']),
    },
    expansion: planet.expansion,
  };
}

function createCleanPlanetBase(planet: ExtendedPlanetState): ExtendedPlanetState {
  const defs = itemDefinitions;
  const base = planet.id === 'planet-1'
    ? createStandardStart(defs)
    : createInitialState(defs, createStarterConfig(getPlanetConfigFromInitialState(planet)));

  const extended = base as ExtendedPlanetState;
  extended.id = planet.id;
  extended.name = planet.name;
  extended.startTurn = planet.startTurn;
  extended.currentTurn = planet.startTurn;
  extended.expansion = planet.expansion;
  return extended;
}

function withPlanetMetadata(
  snapshot: PlanetState,
  existing: ExtendedPlanetState
): ExtendedPlanetState {
  return {
    ...snapshot,
    id: existing.id,
    name: existing.name,
    startTurn: existing.startTurn,
    currentTurn: snapshot.currentTurn ?? existing.currentTurn,
    expansion: existing.expansion,
    timeline: existing.timeline,
  } as ExtendedPlanetState;
}

function getPlanetIdByIndex(
  gameState: GameState,
  planetIndex: number
): string | undefined {
  return Array.from(gameState.planets.keys())[planetIndex];
}

function getPlanetIndexById(gameState: GameState, planetId: string): number {
  return Array.from(gameState.planets.keys()).indexOf(planetId);
}

function getPlanetTimelineEndTurn(planet: ExtendedPlanetState): number {
  const totalTurns = planet.timeline?.getTotalTurns() ?? 200;
  return planet.startTurn + totalTurns - 1;
}

export function getFirstUsableOutpostShipTurn(
  gameState: GameState,
  sourcePlanetId: string,
  fromTurn: number = 1
): number | null {
  const sourcePlanet = gameState.planets.get(sourcePlanetId);
  if (!sourcePlanet) return null;

  const startTurn = Math.max(sourcePlanet.startTurn, Math.floor(fromTurn));
  const endTurn = getPlanetTimelineEndTurn(sourcePlanet);

  const reserved = getReservedOutpostShipCount(sourcePlanet);
  for (let turn = startTurn; turn <= endTurn; turn++) {
    const state = sourcePlanet.timeline?.getStateAtTurn(turn) ?? sourcePlanet;
    const outpostShips = state.completedCounts?.[OUTPOST_SHIP_ID] ?? 0;
    if (outpostShips > reserved) {
      return turn;
    }
  }

  return null;
}

export interface PlanetExpansionPlan {
  config: PlanetConfig;
  method: ExpansionMethod;
  sourcePlanetId: string;
  departureTurn: number;
  arrivalTurn: number;
  travelTime: number;
  soldierCost?: number;
}

export function resolveExpansionTravelTicks(expansion: PlanetExpansionConfig): number {
  if (expansion.travelTicks !== undefined) {
    if (!Number.isFinite(expansion.travelTicks) || Math.floor(expansion.travelTicks) < MIN_TRAVEL_TICKS) {
      throw new Error(`Travel time must be at least ${MIN_TRAVEL_TICKS} tick.`);
    }
    return Math.floor(expansion.travelTicks);
  }
  if (expansion.travelChoice !== undefined) {
    return getExpansionTravelTime(expansion.travelChoice);
  }
  return DEFAULT_TRAVEL_TICKS;
}

function getFirstUsableInvasionTurn(
  gameState: GameState,
  sourcePlanetId: string,
  soldierCost: number,
  fromTurn: number = 1
): number | null {
  const sourcePlanet = gameState.planets.get(sourcePlanetId);
  if (!sourcePlanet) return null;

  const startTurn = Math.max(sourcePlanet.startTurn, Math.floor(fromTurn));
  const endTurn = getPlanetTimelineEndTurn(sourcePlanet);
  for (let turn = startTurn; turn <= endTurn; turn++) {
    const state = sourcePlanet.timeline?.getStateAtTurn(turn) ?? sourcePlanet;
    const hasShip = (state.completedCounts?.[INVASION_SHIP_ID] ?? 0) >= 1;
    const hasSoldiers = (state.population?.soldiers ?? 0) >= soldierCost;
    if (hasShip && hasSoldiers) return turn;
  }
  return null;
}

function planOutpostExpansion(
  gameState: GameState,
  config: PlanetConfig,
  expansion: PlanetExpansionConfig,
  resolvedSourcePlanetId: string,
  sourcePlanetIndex: number,
  travelTime: number
): PlanetExpansionPlan {
  const desiredDepartureTurn = Math.max(1, config.startTurn - travelTime);
  const departureTurn =
    expansion.departureTurn ??
    getFirstUsableOutpostShipTurn(gameState, resolvedSourcePlanetId, desiredDepartureTurn);

  if (departureTurn === null) {
    throw new Error('No usable outpost ship is available. Build an Outpost Ship first.');
  }

  const sourcePlanet = gameState.planets.get(resolvedSourcePlanetId);
  const sourceState = sourcePlanet?.timeline?.getStateAtTurn(departureTurn) ?? sourcePlanet;
  const reserved = sourcePlanet ? getReservedOutpostShipCount(sourcePlanet) : RESERVED_OUTPOST_SHIPS;
  if ((sourceState?.completedCounts?.[OUTPOST_SHIP_ID] ?? 0) <= reserved) {
    throw new Error(`No usable outpost ship is available on turn ${departureTurn}.`);
  }

  const hasCustomTicks = expansion.travelTicks !== undefined;
  const arrivalTurn = hasCustomTicks
    ? departureTurn + travelTime
    : Math.max(config.startTurn, departureTurn + travelTime);
  const nextExpansion: PlanetExpansionConfig = hasCustomTicks
    ? { method: 'outpost', travelTicks: travelTime, sourcePlanetIndex, departureTurn }
    : {
        travelChoice: expansion.travelChoice ?? DEFAULT_EXPANSION_TRAVEL_CHOICE,
        sourcePlanetIndex,
        departureTurn,
      };

  return {
    config: { ...config, startTurn: arrivalTurn, expansion: nextExpansion },
    method: 'outpost',
    sourcePlanetId: resolvedSourcePlanetId,
    departureTurn,
    arrivalTurn,
    travelTime,
  };
}

function planInvasionExpansion(
  gameState: GameState,
  config: PlanetConfig,
  expansion: PlanetExpansionConfig,
  resolvedSourcePlanetId: string,
  sourcePlanetIndex: number,
  travelTime: number
): PlanetExpansionPlan {
  const soldierCost = Math.floor(expansion.soldierCost ?? 0);
  if (!Number.isFinite(soldierCost) || soldierCost < 1) {
    throw new Error('Soldier cost must be at least 1 for an invasion.');
  }

  const desiredDepartureTurn = Math.max(1, config.startTurn - travelTime);
  const departureTurn =
    expansion.departureTurn ??
    getFirstUsableInvasionTurn(gameState, resolvedSourcePlanetId, soldierCost, desiredDepartureTurn);
  if (departureTurn === null) {
    throw new Error('Invasion requires an Invasion Ship and enough soldiers on the source planet.');
  }

  const sourcePlanet = gameState.planets.get(resolvedSourcePlanetId);
  const sourceState = sourcePlanet?.timeline?.getStateAtTurn(departureTurn) ?? sourcePlanet;
  if ((sourceState?.completedCounts?.[INVASION_SHIP_ID] ?? 0) < 1) {
    throw new Error(`No Invasion Ship is available on turn ${departureTurn}.`);
  }
  const availableSoldiers = Math.floor(sourceState?.population?.soldiers ?? 0);
  if (availableSoldiers < soldierCost) {
    throw new Error(
      `Not enough soldiers on turn ${departureTurn} (need ${soldierCost}, have ${availableSoldiers}).`
    );
  }

  const arrivalTurn = departureTurn + travelTime;
  return {
    config: {
      ...config,
      startTurn: arrivalTurn,
      expansion: {
        method: 'invasion',
        travelTicks: travelTime,
        sourcePlanetIndex,
        departureTurn,
        soldierCost,
      },
    },
    method: 'invasion',
    sourcePlanetId: resolvedSourcePlanetId,
    departureTurn,
    arrivalTurn,
    travelTime,
    soldierCost,
  };
}

export function planPlanetExpansion(
  gameState: GameState,
  config: PlanetConfig,
  sourcePlanetId: string = gameState.currentPlanetId
): PlanetExpansionPlan {
  const expansion = config.expansion;
  if (!expansion) {
    throw new Error('Expansion configuration is required');
  }

  const travelTime = resolveExpansionTravelTicks(expansion);
  const resolvedSourcePlanetId =
    expansion.sourcePlanetIndex !== undefined
      ? getPlanetIdByIndex(gameState, expansion.sourcePlanetIndex)
      : sourcePlanetId;

  if (!resolvedSourcePlanetId || !gameState.planets.has(resolvedSourcePlanetId)) {
    throw new Error('Expansion source planet is unavailable');
  }

  const sourcePlanetIndex = getPlanetIndexById(gameState, resolvedSourcePlanetId);
  const method = expansion.method ?? 'outpost';
  if (method === 'invasion') {
    return planInvasionExpansion(gameState, config, expansion, resolvedSourcePlanetId, sourcePlanetIndex, travelTime);
  }
  return planOutpostExpansion(gameState, config, expansion, resolvedSourcePlanetId, sourcePlanetIndex, travelTime);
}

function applyOutpostDeparture(state: PlanetState): void {
  const current = state.completedCounts[OUTPOST_SHIP_ID] ?? 0;
  const remaining = Math.max(0, current - 1);
  if (remaining === 0) {
    delete state.completedCounts[OUTPOST_SHIP_ID];
  } else {
    state.completedCounts[OUTPOST_SHIP_ID] = remaining;
  }
}

function applyInvasionDeparture(state: PlanetState, soldierCost: number): void {
  state.population.soldiers = Math.max(0, state.population.soldiers - soldierCost);
}

function computeTransferLoadShortfall(state: PlanetState, transfer: PlanetTransfer): string | null {
  const { cargo, shipId, shipCount, departureTurn } = transfer;
  const issues: string[] = [];
  const availableShips = state.completedCounts[shipId] ?? 0;
  if (availableShips < shipCount) {
    const shipName = getDefs()[shipId]?.name ?? shipId;
    issues.push(`${shipName}: need ${shipCount}, have ${availableShips}`);
  }
  const checks: Array<[string, number, number]> = [
    ['metal', cargo.metal, Math.floor(state.stocks.metal)],
    ['mineral', cargo.mineral, Math.floor(state.stocks.mineral)],
    ['food', cargo.food, Math.floor(state.stocks.food)],
    ['energy', cargo.energy, Math.floor(state.stocks.energy)],
    ['idle workers', cargo.workers, Math.floor(state.population.workersIdle)],
    ['soldiers', cargo.soldiers, Math.floor(state.population.soldiers)],
    ['scientists', cargo.scientists, Math.floor(state.population.scientists)],
  ];
  for (const [label, need, have] of checks) {
    if (need > have) {
      issues.push(`${label}: need ${need}, have ${have}`);
    }
  }
  return issues.length > 0 ? `T${departureTurn} departure short — ${issues.join('; ')}` : null;
}

function applyTransferLoad(state: PlanetState, transfer: PlanetTransfer): void {
  const shortfall = computeTransferLoadShortfall(state, transfer);
  if (shortfall) {
    state.transferWarnings = { ...(state.transferWarnings ?? {}), [transfer.id]: shortfall };
  }
  const { cargo, shipId, shipCount } = transfer;
  state.stocks.metal = Math.max(0, state.stocks.metal - cargo.metal);
  state.stocks.mineral = Math.max(0, state.stocks.mineral - cargo.mineral);
  state.stocks.food = Math.max(0, state.stocks.food - cargo.food);
  state.stocks.energy = Math.max(0, state.stocks.energy - cargo.energy);
  const takenWorkers = Math.min(cargo.workers, state.population.workersIdle);
  state.population.workersTotal = Math.max(0, state.population.workersTotal - takenWorkers);
  state.population.workersIdle = Math.max(0, state.population.workersIdle - takenWorkers);
  state.population.soldiers = Math.max(0, state.population.soldiers - cargo.soldiers);
  state.population.scientists = Math.max(0, state.population.scientists - cargo.scientists);
  const remainingShips = Math.max(0, (state.completedCounts[shipId] ?? 0) - shipCount);
  if (remainingShips === 0) {
    delete state.completedCounts[shipId];
  } else {
    state.completedCounts[shipId] = remainingShips;
  }
}

function applyTransferUnload(state: PlanetState, transfer: PlanetTransfer): void {
  const { cargo, shipId, shipCount } = transfer;
  state.stocks.metal += cargo.metal;
  state.stocks.mineral += cargo.mineral;
  state.stocks.food += cargo.food;
  state.stocks.energy += cargo.energy;
  state.population.workersTotal += cargo.workers;
  state.population.workersIdle += cargo.workers;
  state.population.soldiers += cargo.soldiers;
  state.population.scientists += cargo.scientists;
  state.completedCounts[shipId] = (state.completedCounts[shipId] ?? 0) + shipCount;
}

function collectEventsForPlanet(
  gameState: GameState,
  planetIdx: number,
  planetStartTurn: number
): { startTurnEvents: Array<(state: PlanetState) => void>; futureEvents: TimelineTurnEvent[] } {
  const startTurnEvents: Array<(state: PlanetState) => void> = [];
  const futureEvents: TimelineTurnEvent[] = [];

  const pushEvent = (turn: number, apply: (state: PlanetState) => void) => {
    if (turn === planetStartTurn) {
      startTurnEvents.push(apply);
    } else if (turn > planetStartTurn) {
      futureEvents.push({ turn, apply });
    }
  };

  for (const planet of gameState.planets.values()) {
    const exp = planet.expansion;
    if (exp?.sourcePlanetIndex !== planetIdx || exp.departureTurn === undefined) continue;
    if (exp.method === 'invasion') {
      const cost = Math.max(1, Math.floor(exp.soldierCost ?? 1));
      pushEvent(exp.departureTurn, (s) => applyInvasionDeparture(s, cost));
    } else {
      pushEvent(exp.departureTurn, applyOutpostDeparture);
    }
  }

  for (const transfer of gameState.transfers) {
    if (transfer.sourcePlanetIndex === planetIdx) {
      pushEvent(transfer.departureTurn, (s) => applyTransferLoad(s, transfer));
    }
    if (transfer.destPlanetIndex === planetIdx) {
      const arrivalTurn = transfer.departureTurn + transfer.travelTicks;
      pushEvent(arrivalTurn, (s) => applyTransferUnload(s, transfer));
    }
  }

  return { startTurnEvents, futureEvents };
}

function applyPlanetEventAtTurn(
  gameState: GameState,
  planetId: string,
  turn: number,
  apply: (state: PlanetState) => void
): GameState {
  const planet = gameState.planets.get(planetId);
  if (!planet?.timeline) {
    throw new Error('Target planet timeline is unavailable');
  }
  if (turn === planet.startTurn) {
    const ok = planet.timeline.mutateAtTurn(planet.startTurn, apply);
    if (!ok) {
      throw new Error(`Unable to apply event on turn ${turn}`);
    }
  } else if (turn > planet.startTurn) {
    planet.timeline.addTurnEvent(turn, apply);
  }
  const currentTurn = planet.currentTurn ?? planet.startTurn;
  const snap = planet.timeline.getStateAtTurn(currentTurn) ?? planet;
  const planets = new Map(gameState.planets);
  planets.set(planetId, withPlanetMetadata(snap, planet));
  return { ...gameState, planets };
}

function reapplyAllScheduledEvents(gameState: GameState): GameState {
  const planets = new Map(gameState.planets);
  const planetIds = Array.from(planets.keys());

  for (let idx = 0; idx < planetIds.length; idx++) {
    const planetId = planetIds[idx];
    const planet = planets.get(planetId);
    if (!planet?.timeline) continue;

    const { startTurnEvents, futureEvents } = collectEventsForPlanet(gameState, idx, planet.startTurn);
    if (startTurnEvents.length > 0) {
      planet.timeline.mutateAtTurn(planet.startTurn, (s) => {
        for (const apply of startTurnEvents) apply(s);
      });
    }
    planet.timeline.setTurnEvents(futureEvents);

    const currentTurn = planet.currentTurn ?? planet.startTurn;
    const currentSnapshot = planet.timeline.getStateAtTurn(currentTurn) ?? planet;
    planets.set(planetId, withPlanetMetadata(currentSnapshot, planet));
  }

  return { ...gameState, planets };
}

function resetWorkItemForStart(
  item: WorkItem,
  startTurn: number,
  defs: Record<string, ItemDefinition>
): WorkItem {
  const def = defs[item.itemId];
  return {
    ...item,
    status: 'pending',
    turnsRemaining: item.isWait ? item.turnsRemaining : def?.durationTurns ?? item.turnsRemaining,
    queuedTurn: startTurn,
    startTurn: undefined,
    completionTurn: undefined,
  };
}

function getInitialLanePlans(planet: ExtendedPlanetState): Record<LaneId, WorkItem[]> {
  const initialState = planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
  return PLANET_LANES.reduce((plans, laneId) => {
    const lane = initialState.lanes[laneId];
    plans[laneId] = [
      ...(lane.active ? [lane.active] : []),
      ...lane.pendingQueue,
    ];
    return plans;
  }, {} as Record<LaneId, WorkItem[]>);
}

function applyLanePlans(
  planet: ExtendedPlanetState,
  lanePlans: Record<LaneId, WorkItem[]>,
  startTurn: number
): void {
  for (const laneId of PLANET_LANES) {
    const lane = planet.lanes[laneId];
    lane.pendingQueue = [];
    lane.active = null;
    lane.completionHistory = [];

    for (const item of lanePlans[laneId]) {
      lane.pendingQueue.push(resetWorkItemForStart(item, startTurn, getDefs()));
      tryActivateNext(planet, laneId);
    }
  }
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create initial game state with homeworld
 */
export function createInitialGameState(): GameState {
  const homeworld = createStandardStart(itemDefinitions) as ExtendedPlanetState;

  // Add extended fields
  homeworld.id = 'planet-1';
  homeworld.name = 'Homeworld';
  homeworld.startTurn = 1;

  // Keep research lane but empty (for compatibility with turn engine)
  // Research is handled globally but we need the lane structure

  // Create timeline for homeworld (completely lazy - computes on-demand)
  homeworld.timeline = new Timeline(homeworld);

  const planets = new Map<string, ExtendedPlanetState>();
  planets.set('planet-1', homeworld);

  return {
    planets,
    currentPlanetId: 'planet-1',
    globalResearch: createInitialGlobalResearchState(),
    transfers: [],
    nextPlanetId: 2,
    nextTransferId: 1,
    maxPlanets: STARTING_PLANET_LIMIT,
  };
}

/**
 * Add a new planet to the game
 */
export function addPlanet(
  gameState: GameState,
  config: PlanetConfig,
  options?: { force?: boolean }
): GameState {
  let effectiveConfig = config;
  let expansionPlan: PlanetExpansionPlan | null = null;

  if (config.expansion) {
    try {
      expansionPlan = planPlanetExpansion(
        gameState,
        config,
        gameState.currentPlanetId
      );
      effectiveConfig = expansionPlan.config;
    } catch (err) {
      if (!options?.force) throw err;
      effectiveConfig = { ...config, startTurn: Math.max(1, Math.floor(config.startTurn) || 1) };
    }
  }

  const requestedPlanetNumber = gameState.planets.size + 1;
  if (!options?.force && requestedPlanetNumber > BASE_PLANET_LIMIT) {
    const effectiveLimit = getPlanetLimitAtTurn(
      gameState,
      effectiveConfig.startTurn
    );
    if (requestedPlanetNumber > effectiveLimit) {
      throw new Error(`Maximum planet limit reached for turn ${effectiveConfig.startTurn}`);
    }
  }

  const planetId = `planet-${gameState.nextPlanetId}`;
  const starterConfig = createStarterConfig(effectiveConfig);
  const newPlanet = createInitialState(itemDefinitions, starterConfig) as ExtendedPlanetState;

  newPlanet.id = planetId;
  newPlanet.name = effectiveConfig.name;
  newPlanet.startTurn = effectiveConfig.startTurn;
  newPlanet.currentTurn = effectiveConfig.startTurn;
  newPlanet.expansion = effectiveConfig.expansion;
  newPlanet.completedResearch = getCompletedResearchAtTurnFromPlan(
    gameState,
    getResearchCompletionTurns(gameState),
    effectiveConfig.startTurn
  );
  newPlanet.timeline = new Timeline(newPlanet);

  const newPlanets = new Map(gameState.planets);
  newPlanets.set(planetId, newPlanet);

  let nextState: GameState = {
    ...gameState,
    planets: newPlanets,
    nextPlanetId: gameState.nextPlanetId + 1,
  };

  if (expansionPlan) {
    const plan = expansionPlan;
    nextState = applyPlanetEventAtTurn(nextState, plan.sourcePlanetId, plan.departureTurn, (s) => {
      if (plan.method === 'invasion') {
        applyInvasionDeparture(s, plan.soldierCost ?? 1);
      } else {
        applyOutpostDeparture(s);
      }
    });
  } else if (options?.force && effectiveConfig.expansion?.sourcePlanetIndex !== undefined && effectiveConfig.expansion.departureTurn !== undefined) {
    const sourceId = getPlanetIdByIndex(nextState, effectiveConfig.expansion.sourcePlanetIndex);
    const source = sourceId ? nextState.planets.get(sourceId) : undefined;
    const depTurn = Math.max(source?.startTurn ?? 1, Math.floor(effectiveConfig.expansion.departureTurn));
    if (sourceId && source?.timeline) {
      const exp = effectiveConfig.expansion;
      nextState = applyPlanetEventAtTurn(nextState, sourceId, depTurn, (s) => {
        if (exp.method === 'invasion') {
          applyInvasionDeparture(s, Math.max(1, Math.floor(exp.soldierCost ?? 1)));
        } else {
          applyOutpostDeparture(s);
        }
      });
    }
  }

  return nextState;
}

function validateTransferInput(
  gameState: GameState,
  input: PlanetTransferInput,
  force: boolean = false
): {
  sourcePlanetId: string;
  destPlanetId: string;
  sourcePlanet: ExtendedPlanetState;
  destPlanet: ExtendedPlanetState;
  normalized: PlanetTransferInput;
} {
  if (input.sourcePlanetIndex === input.destPlanetIndex) {
    throw new Error('Source and destination planets must be different.');
  }
  const sourcePlanetId = getPlanetIdByIndex(gameState, input.sourcePlanetIndex);
  const destPlanetId = getPlanetIdByIndex(gameState, input.destPlanetIndex);
  const sourcePlanet = sourcePlanetId ? gameState.planets.get(sourcePlanetId) : undefined;
  const destPlanet = destPlanetId ? gameState.planets.get(destPlanetId) : undefined;
  if (!sourcePlanetId || !destPlanetId || !sourcePlanet?.timeline || !destPlanet?.timeline) {
    throw new Error('Transfer source or destination planet is unavailable.');
  }
  if (!isTransportShipId(input.shipId)) {
    throw new Error(`Unsupported transport ship: ${input.shipId}`);
  }
  const shipCount = Math.max(1, Math.floor(input.shipCount) || 0);
  if (!force && (!Number.isFinite(input.shipCount) || Math.floor(input.shipCount) < 1)) {
    throw new Error('At least 1 transport ship is required.');
  }
  const travelTicks = Math.max(MIN_TRAVEL_TICKS, Math.floor(input.travelTicks) || 0);
  if (!force && (!Number.isFinite(input.travelTicks) || Math.floor(input.travelTicks) < MIN_TRAVEL_TICKS)) {
    throw new Error(`Travel time must be at least ${MIN_TRAVEL_TICKS} tick.`);
  }
  const rawDeparture = Math.floor(input.departureTurn);
  const departureTurn = force ? Math.max(sourcePlanet.startTurn, rawDeparture || sourcePlanet.startTurn) : rawDeparture;
  if (!force && departureTurn < sourcePlanet.startTurn) {
    throw new Error(`Departure turn T${departureTurn} is before source planet starts (T${sourcePlanet.startTurn}).`);
  }
  const arrivalTurn = departureTurn + travelTicks;
  if (!force && arrivalTurn < destPlanet.startTurn) {
    throw new Error(
      `Transfer arrives on T${arrivalTurn}, before ${destPlanet.name} exists (start turn T${destPlanet.startTurn}).`
    );
  }
  const cargo = normalizeTransportCargo(input.cargo);
  if (!force) {
    const capacity = getTransportCapacity(input.shipId, shipCount);
    for (const key of TRANSPORT_CARGO_KEYS) {
      if (cargo[key] > capacity[key]) {
        throw new Error(`Cargo exceeds ship capacity for ${key} (max ${capacity[key]}).`);
      }
    }
    const sourceState = sourcePlanet.timeline.getStateAtTurn(departureTurn);
    if (!sourceState) {
      throw new Error(`Source planet has no simulated state on turn ${departureTurn}.`);
    }
    const availableShips = sourceState.completedCounts[input.shipId] ?? 0;
    if (availableShips < shipCount) {
      throw new Error(`Not enough ${input.shipId} ships on turn ${departureTurn} (need ${shipCount}, have ${availableShips}).`);
    }
    validateSourceCargoAvailability(sourceState, cargo, departureTurn);
  }
  return {
    sourcePlanetId,
    destPlanetId,
    sourcePlanet,
    destPlanet,
    normalized: { ...input, shipCount, departureTurn, travelTicks, cargo },
  };
}

function validateSourceCargoAvailability(
  sourceState: PlanetState,
  cargo: TransportCargo,
  departureTurn: number
): void {
  const checks: Array<[string, number, number]> = [
    ['metal', cargo.metal, Math.floor(sourceState.stocks.metal)],
    ['mineral', cargo.mineral, Math.floor(sourceState.stocks.mineral)],
    ['food', cargo.food, Math.floor(sourceState.stocks.food)],
    ['energy', cargo.energy, Math.floor(sourceState.stocks.energy)],
    ['idle workers', cargo.workers, Math.floor(sourceState.population.workersIdle)],
    ['soldiers', cargo.soldiers, Math.floor(sourceState.population.soldiers)],
    ['scientists', cargo.scientists, Math.floor(sourceState.population.scientists)],
  ];
  for (const [label, needed, have] of checks) {
    if (needed > have) {
      throw new Error(`Not enough ${label} on turn ${departureTurn} (need ${needed}, have ${have}).`);
    }
  }
}

export function addTransfer(
  gameState: GameState,
  input: PlanetTransferInput,
  preserveId?: string,
  options?: { force?: boolean }
): { gameState: GameState; transferId: string } {
  const { sourcePlanetId, destPlanetId, normalized } =
    validateTransferInput(gameState, input, options?.force);

  const transferId = preserveId ?? `tr_${gameState.nextTransferId}`;
  const transfer: PlanetTransfer = { id: transferId, ...normalized };
  let nextState: GameState = {
    ...gameState,
    transfers: [...gameState.transfers, transfer],
    nextTransferId: gameState.nextTransferId + 1,
  };

  nextState = applyPlanetEventAtTurn(nextState, sourcePlanetId, transfer.departureTurn, (s) =>
    applyTransferLoad(s, transfer)
  );
  const arrivalTurn = transfer.departureTurn + transfer.travelTicks;
  nextState = applyPlanetEventAtTurn(nextState, destPlanetId, arrivalTurn, (s) =>
    applyTransferUnload(s, transfer)
  );

  return { gameState: nextState, transferId };
}

export function removeTransfer(gameState: GameState, transferId: string): GameState {
  const exists = gameState.transfers.some((t) => t.id === transferId);
  if (!exists) return gameState;

  return refreshLocalResearchGates({
    ...gameState,
    transfers: gameState.transfers.filter((t) => t.id !== transferId),
  });
}

/**
 * Switch to a different planet
 */
export function switchPlanet(gameState: GameState, planetId: string): GameState {
  if (!gameState.planets.has(planetId)) {
    throw new Error(`Planet ${planetId} does not exist`);
  }

  return {
    ...gameState,
    currentPlanetId: planetId,
  };
}

/**
 * Get the current planet state
 */
export function getCurrentPlanet(gameState: GameState): ExtendedPlanetState {
  const planet = gameState.planets.get(gameState.currentPlanetId);
  if (!planet) {
    throw new Error(`Current planet ${gameState.currentPlanetId} not found`);
  }
  return planet;
}

/**
 * Check if any planet has research prerequisites (lab + scientists)
 */
export function hasResearchPrerequisites(gameState: GameState): boolean {
  for (const planet of gameState.planets.values()) {
    if (planet.completedCounts['research_lab'] > 0 && planet.population.scientists > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Get total research points across all planets
 */
export function getTotalResearchPoints(gameState: GameState): number {
  return gameState.globalResearch.stock || 0;
}

export function updatePlanetConfig(
  gameState: GameState,
  planetId: string,
  config: PlanetConfig
): GameState {
  const planet = gameState.planets.get(planetId);
  if (!planet) {
    throw new Error(`Planet ${planetId} does not exist`);
  }
  if (planetId === 'planet-1') {
    throw new Error('Homeworld cannot be edited');
  }
  const planetNumber = Array.from(gameState.planets.keys()).indexOf(planetId) + 1;
  if (planetNumber > BASE_PLANET_LIMIT) {
    const effectiveLimit = getPlanetLimitAtTurn(gameState, config.startTurn);
    if (planetNumber > effectiveLimit) {
      throw new Error(`Maximum planet limit reached for turn ${config.startTurn}`);
    }
  }

  const lanePlans = getInitialLanePlans(planet);
  const updatedPlanet = createInitialState(itemDefinitions, createStarterConfig(config)) as ExtendedPlanetState;
  const completionTurns = getResearchCompletionTurns(gameState);
  updatedPlanet.id = planet.id;
  updatedPlanet.name = config.name;
  updatedPlanet.startTurn = config.startTurn;
  updatedPlanet.currentTurn = config.startTurn;
  updatedPlanet.expansion = config.expansion ?? planet.expansion;
  updatedPlanet.completedResearch = getCompletedResearchAtTurnFromPlan(gameState, completionTurns, config.startTurn);
  applyLanePlans(
    updatedPlanet,
    refreshLanePlansResearchGates(gameState, lanePlans, config.startTurn, getDefs(), completionTurns),
    config.startTurn
  );
  updatedPlanet.timeline = new Timeline(updatedPlanet);

  const newPlanets = new Map(gameState.planets);
  newPlanets.set(planetId, updatedPlanet);
  const nextState: GameState = {
    ...gameState,
    planets: newPlanets,
    currentPlanetId: planetId,
  };
  const planetIdx = getPlanetIndexById(nextState, planetId);
  const { startTurnEvents, futureEvents } = collectEventsForPlanet(nextState, planetIdx, updatedPlanet.startTurn);
  if (startTurnEvents.length > 0) {
    updatedPlanet.timeline.mutateAtTurn(updatedPlanet.startTurn, (s) => {
      for (const apply of startTurnEvents) apply(s);
    });
  }
  updatedPlanet.timeline.setTurnEvents(futureEvents);
  const snap = updatedPlanet.timeline.getStateAtTurn(updatedPlanet.startTurn) ?? updatedPlanet;
  newPlanets.set(planetId, withPlanetMetadata(snap, updatedPlanet));
  return {
    ...nextState,
    planets: newPlanets,
  };
}

export function refreshLocalResearchGates(gameState: GameState): GameState {
  const completionTurns = getResearchCompletionTurns(gameState);
  const newPlanets = new Map<string, ExtendedPlanetState>();

  for (const [planetId, planet] of gameState.planets.entries()) {
    const lanePlans = getInitialLanePlans(planet);
    const refreshedStart = createCleanPlanetBase(planet);
    refreshedStart.completedResearch = getCompletedResearchAtTurnFromPlan(
      gameState,
      completionTurns,
      planet.startTurn
    );

    applyLanePlans(
      refreshedStart,
      refreshLanePlansResearchGates(
        gameState,
        lanePlans,
        planet.startTurn,
        getDefs(),
        completionTurns
      ),
      planet.startTurn
    );

    const timeline = new Timeline(refreshedStart, planet.timeline?.getTotalTurns());
    const currentTurn = planet.currentTurn ?? planet.startTurn;
    const currentSnapshot = timeline.getStateAtTurn(currentTurn) ?? refreshedStart;
    const refreshedPlanet = {
      ...currentSnapshot,
      id: planet.id,
      name: planet.name,
      startTurn: planet.startTurn,
      currentTurn,
      expansion: planet.expansion,
      timeline,
    } as ExtendedPlanetState;

    newPlanets.set(planetId, refreshedPlanet);
  }

  return reapplyAllScheduledEvents({
    ...gameState,
    planets: newPlanets,
  });
}

function sameStringList(a?: string[], b?: string[]): boolean {
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

function isPlanetResearchGateStale(
  gameState: GameState,
  planet: ExtendedPlanetState,
  defs: Record<string, ItemDefinition>,
  completionTurns: Map<string, number>,
): boolean {
  const start = planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
  const expectedCompleted = getCompletedResearchAtTurnFromPlan(gameState, completionTurns, planet.startTurn);
  if (!sameStringList(start.completedResearch, expectedCompleted)) return true;

  for (const laneId of PLANET_LANES) {
    const lane = start.lanes[laneId];
    const items = [...(lane.active ? [lane.active] : []), ...lane.pendingQueue];
    for (const item of items) {
      const updated = refreshWorkItemResearchGate(gameState, item, planet.startTurn, defs, completionTurns);
      if (
        updated.minStartTurn !== item.minStartTurn ||
        !sameStringList(updated.scheduledResearch, item.scheduledResearch) ||
        !sameStringList(updated.blockedResearch, item.blockedResearch)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Updates research gates on a single planet's timeline in-place when scientist or queue
 * changes shifted research completion turns. Returns true if anything changed.
 */
export function syncPlanetResearchGatesInPlace(
  gameState: GameState,
  planetId: string,
): boolean {
  const planet = gameState.planets.get(planetId);
  if (!planet?.timeline) return false;
  const defs = getDefs();
  const completionTurns = getResearchCompletionTurns(gameState);
  if (!isPlanetResearchGateStale(gameState, planet, defs, completionTurns)) {
    return false;
  }

  const expectedCompleted = getCompletedResearchAtTurnFromPlan(gameState, completionTurns, planet.startTurn);
  planet.timeline.mutateAtTurn(planet.startTurn, (s) => {
    s.completedResearch = expectedCompleted;
    for (const laneId of PLANET_LANES) {
      const lane = s.lanes[laneId];
      if (lane.active) {
        lane.active = refreshWorkItemResearchGate(gameState, lane.active, planet.startTurn, defs, completionTurns);
      }
      lane.pendingQueue = lane.pendingQueue.map((item) =>
        refreshWorkItemResearchGate(gameState, item, planet.startTurn, defs, completionTurns),
      );
      tryActivateNext(s, laneId);
    }
  });
  return true;
}

/**
 * Rebuilds planet research gates only when at least one planet has stale gates.
 * Runs at most 2 passes so a gate shift that changes worker/scientist timing converges cleanly.
 */
export function syncLocalResearchGatesIfStale(gameState: GameState): GameState {
  const defs = getDefs();
  let current = gameState;
  const MAX_PASSES = 2;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const completionTurns = getResearchCompletionTurns(current);
    let anyStale = false;
    for (const planet of current.planets.values()) {
      if (isPlanetResearchGateStale(current, planet, defs, completionTurns)) {
        anyStale = true;
        break;
      }
    }
    if (!anyStale) break;
    current = refreshLocalResearchGates(current);
  }
  return current;
}

/**
 * Returns a reason string if the planet cannot be removed, or null if it can.
 */
export function canRemovePlanet(gameState: GameState, planetId: string): string | null {
  if (planetId === 'planet-1') return 'The homeworld cannot be removed.';
  if (!gameState.planets.has(planetId)) return 'Planet not found.';

  const planetKeys = Array.from(gameState.planets.keys());
  const planetIdx = planetKeys.indexOf(planetId);

  for (const [otherId, other] of gameState.planets.entries()) {
    if (otherId === planetId) continue;
    if (other.expansion?.sourcePlanetIndex === planetIdx) {
      return `Cannot remove: ${other.name} was expanded from this planet.`;
    }
  }
  for (const transfer of gameState.transfers) {
    if (transfer.sourcePlanetIndex === planetIdx || transfer.destPlanetIndex === planetIdx) {
      return 'Cannot remove: cancel scheduled transport transfers involving this planet first.';
    }
  }
  return null;
}

/**
 * Remove a planet from the game. Automatically returns the outpost ship used
 * to colonise it by rebuilding timelines without that expansion.
 */
export function removePlanet(gameState: GameState, planetId: string): GameState {
  const blockReason = canRemovePlanet(gameState, planetId);
  if (blockReason) throw new Error(blockReason);

  const newPlanets = new Map(gameState.planets);
  newPlanets.delete(planetId);

  const currentPlanetId = gameState.currentPlanetId === planetId
    ? 'planet-1'
    : gameState.currentPlanetId;

  // refreshLocalResearchGates rebuilds timelines and re-applies reapplyExpansionConsumptions
  // only for surviving planets, which automatically returns the outpost ship.
  return refreshLocalResearchGates({
    ...gameState,
    planets: newPlanets,
    currentPlanetId,
  });
}

export function resetToHomeworld(gameState: GameState): GameState {
  const homeworld = createStandardStart(itemDefinitions) as ExtendedPlanetState;
  homeworld.id = 'planet-1';
  homeworld.name = 'Homeworld';
  homeworld.startTurn = 1;
  homeworld.currentTurn = 1;
  homeworld.timeline = new Timeline(homeworld);

  return {
    ...gameState,
    planets: new Map([['planet-1', homeworld]]),
    currentPlanetId: 'planet-1',
    globalResearch: createInitialGlobalResearchState(),
    transfers: [],
    nextPlanetId: 2,
    nextTransferId: 1,
  };
}
