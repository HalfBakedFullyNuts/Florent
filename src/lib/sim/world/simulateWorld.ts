/**
 * Pure deterministic world-level turn simulator.
 *
 * Advances all planets, global research, colonization/invasion departures, and cargo
 * flights together in one unified tick loop — eliminating multi-pass research gate
 * convergence and imperative per-planet turn-event callbacks.
 */

import type { ItemDefinition, LaneState, PlanetState, WorkItem } from '../engine/types';
import { CompletionBuffer } from '../engine/buffers';
import { createDemolishDef, DEMOLISH_PREFIX } from '../engine/demolish';
import { cloneState, generateWorkItemId } from '../engine/helpers';
import { tryActivateNext } from '../engine/lanes';
import { registerDef } from '../engine/defsRegistry';
import { runTurn } from '../engine/turn';
import { createInitialState, createStandardStart } from '../defs/seed';
import {
  STARTING_PLANET_LIMIT,
  STARTING_QUEUE_LENGTH,
  STARTING_RESEARCH_POINTS,
} from '../rules/constants';
import {
  STARTER_PACKAGE,
  STARTING_STRUCTURE_IDS,
  normalizePlanetStarting,
} from '../../constants/planet';
import type { BuildPlan, PlanetPlan, PlanFlight, PlanLaneEntry, PlanResearchEntry } from '../../plan/types';
import { PLAN_LANE_IDS } from '../../plan/types';
import type { WorldResearchSnapshot, WorldTimeline } from './types';

const OUTPOST_SHIP_ID = 'outpost_ship';
const INVASION_SHIP_ID = 'invasion_ship';

function cloneLane(lane: LaneState): LaneState {
  return {
    pendingQueue: lane.pendingQueue.map((item) => ({ ...item })),
    active: lane.active ? { ...lane.active } : null,
    completionHistory: lane.completionHistory.map((item) => ({ ...item })),
    maxQueueDepth: lane.maxQueueDepth,
  };
}

function createColonySeedState(
  planetPlan: PlanetPlan,
  defs: Record<string, ItemDefinition>,
): PlanetState {
  const cfg = planetPlan.config;
  const starting = normalizePlanetStarting(cfg.starting);
  const structures: Record<string, number> = { outpost: 1 };
  for (const id of STARTING_STRUCTURE_IDS) {
    const count = starting.structures[id];
    if (count > 0) structures[id] = count;
  }

  const state = createInitialState(defs, {
    stocks: {
      metal: STARTER_PACKAGE.METAL,
      mineral: STARTER_PACKAGE.MINERAL,
      food: STARTER_PACKAGE.FOOD,
      energy: STARTER_PACKAGE.ENERGY,
    },
    abundance: {
      metal: cfg.abundance.metal,
      mineral: cfg.abundance.mineral,
      food: cfg.abundance.food,
      energy: cfg.abundance.energy,
    },
    population: {
      workersTotal: cfg.expansion?.method === 'invasion' ? 0 : starting.workersTotal,
      soldiers: 0,
      scientists: 0,
    },
    space: {
      groundCap: cfg.space.groundCap,
      orbitalCap: cfg.space.orbitalCap,
    },
    structures,
  });
  state.currentTurn = cfg.startTurn;
  return state;
}

function entryToWorkItem(
  entry: PlanLaneEntry,
  startTurn: number,
  defs: Record<string, ItemDefinition>,
): WorkItem | null {
  if (entry.kind === 'wait') {
    if (entry.turns <= 0) return null;
    return {
      id: generateWorkItemId(),
      itemId: '__wait__',
      status: 'pending',
      quantity: 1,
      turnsRemaining: entry.turns,
      queuedTurn: startTurn,
      isWait: true,
      isAutoWait: false,
    };
  }
  if (entry.kind === 'demolish') {
    const demolishId = `${DEMOLISH_PREFIX}${entry.targetId}`;
    let def = defs[demolishId];
    if (!def && defs[entry.targetId]) {
      def = createDemolishDef(entry.targetId, defs);
      registerDef(def);
    }
    if (!def) return null;
    return {
      id: generateWorkItemId(),
      itemId: def.id,
      status: 'pending',
      quantity: 1,
      turnsRemaining: def.durationTurns,
      queuedTurn: startTurn,
    };
  }
  const def = defs[entry.itemId];
  if (!def) return null;
  return {
    id: generateWorkItemId(),
    itemId: entry.itemId,
    status: 'pending',
    quantity: entry.quantity,
    turnsRemaining: def.durationTurns,
    queuedTurn: startTurn,
    allowShortfall: entry.allowShortfall || undefined,
  };
}

function researchEntryToWorkItem(
  entry: PlanResearchEntry,
  defs: Record<string, ItemDefinition>,
): WorkItem | null {
  if (entry.kind === 'wait') {
    if (entry.turns <= 0) return null;
    return {
      id: generateWorkItemId(),
      itemId: '__wait__',
      status: 'pending',
      quantity: 1,
      turnsRemaining: entry.turns,
      queuedTurn: 1,
      isWait: true,
      isAutoWait: false,
    };
  }
  const def = defs[entry.itemId];
  if (!def) return null;
  return {
    id: generateWorkItemId(),
    itemId: entry.itemId,
    status: 'pending',
    quantity: 1,
    turnsRemaining: def.durationTurns,
    queuedTurn: 1,
  };
}

function applyExpansionDeparture(state: PlanetState, planetPlan: PlanetPlan): void {
  const exp = planetPlan.config.expansion;
  if (!exp) return;
  if (exp.method === 'invasion') {
    const soldierCost = Math.max(0, Math.floor(exp.soldierCost ?? 0));
    if (soldierCost > 0) {
      state.population.soldiers = Math.max(0, state.population.soldiers - soldierCost);
    }
    return;
  }
  const avail = state.completedCounts[OUTPOST_SHIP_ID] ?? 0;
  if (avail > 0) {
    state.completedCounts[OUTPOST_SHIP_ID] = avail - 1;
  }
}

function applyFlightDeparture(state: PlanetState, flight: PlanFlight): void {
  const warnings: string[] = [];
  const haveShips = state.completedCounts[flight.shipId] ?? 0;
  if (haveShips < flight.shipCount) {
    warnings.push(`Needs ${flight.shipCount} ${flight.shipId}, have ${haveShips}`);
  }
  state.completedCounts[flight.shipId] = Math.max(0, haveShips - flight.shipCount);

  const cargo = flight.cargo;
  const stockKeys: Array<['metal' | 'mineral' | 'food' | 'energy', string]> = [
    ['metal', 'metal'],
    ['mineral', 'mineral'],
    ['food', 'food'],
    ['energy', 'energy'],
  ];
  for (const [key, label] of stockKeys) {
    const need = cargo[key];
    if (need <= 0) continue;
    if (state.stocks[key] < need) warnings.push(`Short on ${label}`);
    state.stocks[key] = Math.max(0, state.stocks[key] - need);
  }
  if (cargo.workers > 0) {
    if (state.population.workersIdle < cargo.workers) warnings.push('Short on idle workers');
    const take = Math.min(state.population.workersIdle, cargo.workers);
    state.population.workersIdle = Math.max(0, state.population.workersIdle - take);
    state.population.workersTotal = Math.max(0, state.population.workersTotal - take);
  }
  if (cargo.soldiers > 0) {
    if (state.population.soldiers < cargo.soldiers) warnings.push('Short on soldiers');
    state.population.soldiers = Math.max(0, state.population.soldiers - cargo.soldiers);
  }
  if (cargo.scientists > 0) {
    if (state.population.scientists < cargo.scientists) warnings.push('Short on scientists');
    state.population.scientists = Math.max(0, state.population.scientists - cargo.scientists);
  }

  if (warnings.length > 0) {
    state.transferWarnings = {
      ...(state.transferWarnings ?? {}),
      [flight.id]: warnings.join('; '),
    };
  }
}

function applyFlightArrival(state: PlanetState, flight: PlanFlight): void {
  state.completedCounts[flight.shipId] = (state.completedCounts[flight.shipId] ?? 0) + flight.shipCount;
  const cargo = flight.cargo;
  state.stocks.metal += cargo.metal;
  state.stocks.mineral += cargo.mineral;
  state.stocks.food += cargo.food;
  state.stocks.energy += cargo.energy;

  if (cargo.workers > 0) {
    const workerRoom = Math.max(0, state.housing.workerCap - state.population.workersTotal);
    const added = Math.min(cargo.workers, workerRoom);
    state.population.workersTotal += added;
    state.population.workersIdle += added;
  }
  if (cargo.soldiers > 0) {
    const soldierRoom = Math.max(0, state.housing.soldierCap - state.population.soldiers);
    state.population.soldiers += Math.min(cargo.soldiers, soldierRoom);
  }
  if (cargo.scientists > 0) {
    const sciRoom = Math.max(0, state.housing.scientistCap - state.population.scientists);
    state.population.scientists += Math.min(cargo.scientists, sciRoom);
  }
}

function prereqsMet(completed: string[], def: ItemDefinition): boolean {
  return (def.prerequisites ?? []).every((id) => completed.includes(id));
}

function stepGlobalResearch(
  research: WorldResearchSnapshot,
  totalScientists: number,
  defs: Record<string, ItemDefinition>,
  completionTurns: Map<string, number>,
): WorldResearchSnapshot {
  const lane = cloneLane(research.lane);
  const completed = [...research.completed];
  let stock = research.stock;
  let planetLimit = research.planetLimit;
  let queueLength = research.queueLength;
  const currentTurn = research.turn;

  if (!lane.active && lane.pendingQueue.length > 0) {
    const pending = lane.pendingQueue[0];
    if (pending.isWait) {
      lane.active = { ...pending, status: 'active', startTurn: currentTurn };
      lane.pendingQueue.shift();
    } else {
      const def = defs[pending.itemId];
      const cost = def?.costsPerUnit.research_points ?? 0;
      if (def && prereqsMet(completed, def) && stock >= cost) {
        stock -= cost;
        lane.active = {
          ...pending,
          status: 'active',
          turnsRemaining: def.durationTurns,
          startTurn: currentTurn,
        };
        lane.pendingQueue.shift();
      }
    }
  }

  if (lane.active) {
    lane.active.turnsRemaining -= 1;
    if (lane.active.turnsRemaining <= 0) {
      const completedItem: WorkItem = {
        ...lane.active,
        status: 'completed',
        completionTurn: currentTurn,
      };
      lane.completionHistory.push(completedItem);
      if (!completedItem.isWait && !completed.includes(completedItem.itemId)) {
        completed.push(completedItem.itemId);
        completionTurns.set(completedItem.itemId, currentTurn);
        const def = defs[completedItem.itemId];
        const pl = def?.effectsOnComplete?.planet_limit;
        if (pl) planetLimit = Math.max(planetLimit, pl);
        const ql = def?.effectsOnComplete?.queue_length;
        if (ql) queueLength = Math.max(queueLength, ql);
      }
      lane.active = null;
    }
  }

  stock += totalScientists;

  return {
    turn: currentTurn + 1,
    stock,
    outputPerTurn: totalScientists,
    lane,
    completed,
    planetLimit,
    queueLength,
  };
}

/**
 * Simulate the entire multi-planet empire deterministically from Turn 1 to `maxWorldTurn`.
 */
export function simulateWorld(
  plan: BuildPlan,
  defs: Record<string, ItemDefinition>,
  totalTurns: number = 200,
): WorldTimeline {
  const horizon = Math.max(1, Math.floor(totalTurns));
  const maxStartTurn = plan.planets.reduce((acc, p) => Math.max(acc, p.config.startTurn), 1);
  const maxWorldTurn = maxStartTurn + horizon - 1;

  const livePlanets = new Map<string, { plan: PlanetPlan; state: PlanetState; buffer: CompletionBuffer; activated: boolean }>();
  const planetStates = new Map<string, Map<number, PlanetState>>();

  plan.planets.forEach((planetPlan, idx) => {
    const state =
      idx === 0
        ? createStandardStart(defs)
        : createColonySeedState(planetPlan, defs);
    state.currentTurn = planetPlan.config.startTurn;

    for (const laneId of PLAN_LANE_IDS) {
      for (const entry of planetPlan.lanes[laneId]) {
        const wi = entryToWorkItem(entry, planetPlan.config.startTurn, defs);
        if (wi) state.lanes[laneId].pendingQueue.push(wi);
      }
    }

    livePlanets.set(planetPlan.id, {
      plan: planetPlan,
      state,
      buffer: new CompletionBuffer(),
      activated: false,
    });
    planetStates.set(planetPlan.id, new Map());
  });

  // Index scheduled departures & arrivals by (turn -> actions)
  const expansionDepartures = new Map<number, Array<{ sourceIdx: number; targetPlan: PlanetPlan }>>();
  for (let idx = 1; idx < plan.planets.length; idx++) {
    const targetPlan = plan.planets[idx];
    const exp = targetPlan.config.expansion;
    if (exp?.sourcePlanetIndex !== undefined && exp.departureTurn !== undefined) {
      const bucket = expansionDepartures.get(exp.departureTurn) ?? [];
      bucket.push({ sourceIdx: exp.sourcePlanetIndex, targetPlan });
      expansionDepartures.set(exp.departureTurn, bucket);
    }
  }

  const flightDepartures = new Map<number, PlanFlight[]>();
  const flightArrivals = new Map<number, PlanFlight[]>();
  for (const flight of plan.flights) {
    const depBucket = flightDepartures.get(flight.departureTurn) ?? [];
    depBucket.push(flight);
    flightDepartures.set(flight.departureTurn, depBucket);

    const arrTurn = flight.departureTurn + flight.travelTicks;
    const arrBucket = flightArrivals.get(arrTurn) ?? [];
    arrBucket.push(flight);
    flightArrivals.set(arrTurn, arrBucket);
  }

  const researchQueue: WorkItem[] = [];
  for (const entry of plan.research) {
    const wi = researchEntryToWorkItem(entry, defs);
    if (wi) researchQueue.push(wi);
  }

  let research: WorldResearchSnapshot = {
    turn: 1,
    stock: STARTING_RESEARCH_POINTS,
    outputPerTurn: 0,
    lane: {
      pendingQueue: researchQueue,
      active: null,
      completionHistory: [],
      maxQueueDepth: 9999,
    },
    completed: [],
    planetLimit: STARTING_PLANET_LIMIT,
    queueLength: STARTING_QUEUE_LENGTH,
  };

  const researchStates = new Map<number, WorldResearchSnapshot>();
  const researchCompletionTurns = new Map<string, number>();

  for (let turn = 1; turn <= maxWorldTurn; turn++) {
    // 1. Apply arrivals & departures due on this turn
    const expDeps = expansionDepartures.get(turn);
    if (expDeps) {
      for (const { sourceIdx, targetPlan } of expDeps) {
        const srcPlan = plan.planets[sourceIdx];
        const live = srcPlan ? livePlanets.get(srcPlan.id) : undefined;
        if (live && turn >= live.plan.config.startTurn) {
          applyExpansionDeparture(live.state, targetPlan);
        }
      }
    }

    const fDeps = flightDepartures.get(turn);
    if (fDeps) {
      for (const flight of fDeps) {
        const srcPlan = plan.planets[flight.sourcePlanetIndex];
        const live = srcPlan ? livePlanets.get(srcPlan.id) : undefined;
        if (live && turn >= live.plan.config.startTurn) {
          applyFlightDeparture(live.state, flight);
        }
      }
    }

    const fArrs = flightArrivals.get(turn);
    if (fArrs) {
      for (const flight of fArrs) {
        const dstPlan = plan.planets[flight.destPlanetIndex];
        const live = dstPlan ? livePlanets.get(dstPlan.id) : undefined;
        if (live && turn >= live.plan.config.startTurn) {
          applyFlightArrival(live.state, flight);
        }
      }
    }

    // 2. Sync research into active planets & perform start-turn eager activation on newly started planets
    let totalScientists = 0;
    for (const live of livePlanets.values()) {
      if (turn < live.plan.config.startTurn) continue;
      live.state.completedResearch = [...research.completed];
      live.state.planetLimit = research.planetLimit;
      if (!live.activated) {
        for (const laneId of PLAN_LANE_IDS) {
          tryActivateNext(live.state, laneId);
        }
        live.activated = true;
      }
      totalScientists += live.state.population.scientists;
    }

    // 3. Record start-of-turn snapshots
    const researchSnap: WorldResearchSnapshot = {
      ...research,
      outputPerTurn: totalScientists,
      lane: cloneLane(research.lane),
      completed: [...research.completed],
    };
    researchStates.set(turn, researchSnap);

    for (const [planetId, live] of livePlanets) {
      if (turn < live.plan.config.startTurn) continue;
      const planetEndTurn = live.plan.config.startTurn + horizon - 1;
      if (turn <= planetEndTurn) {
        planetStates.get(planetId)!.set(turn, cloneState(live.state));
      }
    }

    if (turn >= maxWorldTurn) break;

    // 4. Advance global research & active planets by one turn
    research = stepGlobalResearch(research, totalScientists, defs, researchCompletionTurns);

    for (const live of livePlanets.values()) {
      if (turn < live.plan.config.startTurn) continue;
      const planetEndTurn = live.plan.config.startTurn + horizon - 1;
      if (turn < planetEndTurn) {
        runTurn(live.state, live.buffer);
      }
    }
  }

  // Ensure invasion_ship constant stays referenced for clarity/lint
  void INVASION_SHIP_ID;

  return {
    totalTurns: horizon,
    maxWorldTurn,
    planetStates,
    researchStates,
    researchCompletionTurns,
  };
}
