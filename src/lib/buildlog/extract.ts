/**
 * Pure extraction of QC & ranking signals from a GameState.
 * Computes earliest completion milestones across all planets and total counts at
 * turns 200, 250, 300, and 350 without mutating the live timelines.
 */

import type { PlanetState } from '../sim/engine/types';
import { getDefs } from '../sim/engine/defsRegistry';
import type { ExtendedPlanetState, GameState } from '../game/gameState';
import { Timeline } from '../game/state';
import {
  CHECKPOINT_TURNS,
  type BuildLogExtraction,
  type BuildLogMetricCounts,
  type BuildLogMilestones,
  type BuildLogPopulation,
  type BuildLogSnapshot,
  type BuildLogStocks,
  type BuildLogTotalsByTurn,
  type CheckpointTurn,
} from './types';

const SNAPSHOT_INTERVAL = 8;
const HOMEWORLD_ID = 'planet-1';
const MAX_CHECKPOINT_TURN = CHECKPOINT_TURNS[CHECKPOINT_TURNS.length - 1];
const LIGHT_COMBAT_IDS = new Set(['fighter', 'bomber', 'frigate']);

const MILESTONE_ITEM_MAP: Readonly<Record<string, keyof BuildLogMilestones>> = {
  fighter: 'fighter',
  bomber: 'bomber',
  frigate: 'frigate',
  destroyer: 'destroyer',
  cruiser: 'cruiser',
  battleship: 'battleship',
  outpost_ship: 'outpostShip',
  colonization_ship: 'colonyShip',
  colony: 'colony',
  metropolis: 'metropolis',
  invasion_ship: 'invasionShip',
  soldier: 'soldiers',
};

function defsByType(type: string): string[] {
  const defs = getDefs();
  return Object.keys(defs).filter((id) => defs[id].type === type);
}

function extractShips(state: PlanetState): Record<string, number> {
  const ships: Record<string, number> = {};
  for (const id of defsByType('ship')) {
    const count = state.completedCounts?.[id] ?? 0;
    if (count > 0) ships[id] = count;
  }
  return ships;
}

function extractStructures(state: PlanetState): Record<string, number> {
  const structures: Record<string, number> = {};
  for (const id of defsByType('structure')) {
    const count = state.completedCounts?.[id] ?? 0;
    if (count > 0) structures[id] = count;
  }
  return structures;
}

function extractPopulation(state: PlanetState): BuildLogPopulation {
  return {
    workersTotal: state.population.workersTotal,
    soldiers: state.population.soldiers,
    scientists: state.population.scientists,
  };
}

function emptyStocks(): BuildLogStocks {
  return { metal: 0, mineral: 0, food: 0, energy: 0, research_points: 0 };
}

function emptyMilestones(): BuildLogMilestones {
  return {
    firstOutpostShipTurn: null,
    firstSoldierTurn: null,
    lightCombat: null,
    fighter: null,
    bomber: null,
    frigate: null,
    destroyer: null,
    cruiser: null,
    battleship: null,
    outpostShip: null,
    colonyShip: null,
    colony: null,
    metropolis: null,
    invasionShip: null,
    soldiers: null,
  };
}

function emptyMetricCounts(): BuildLogMetricCounts {
  return {
    lightCombat: 0,
    fighter: 0,
    bomber: 0,
    frigate: 0,
    destroyer: 0,
    cruiser: 0,
    battleship: 0,
    outpostShip: 0,
    colonyShip: 0,
    colony: 0,
    metropolis: 0,
    invasionShip: 0,
    soldiers: 0,
  };
}

function emptyTotalsByTurn(): BuildLogTotalsByTurn {
  return {
    200: emptyMetricCounts(),
    250: emptyMetricCounts(),
    300: emptyMetricCounts(),
    350: emptyMetricCounts(),
  };
}

function minTurn(current: number | null, candidate: number): number {
  return current === null ? candidate : Math.min(current, candidate);
}

/** Resolve a planet's state at targetTurn, extending past live timeline length without mutating it. */
function buildPlanetTurnResolver(planet: ExtendedPlanetState): (turn: number) => PlanetState | null {
  const timeline = planet.timeline;
  if (!timeline) return () => null;

  const liveEndTurn = planet.startTurn + timeline.getTotalTurns() - 1;
  let extension: Timeline | null | undefined;

  return (turn: number): PlanetState | null => {
    if (turn < planet.startTurn) return null;
    if (turn <= liveEndTurn) return timeline.getStateAtTurn(turn) ?? null;

    if (extension === undefined) {
      const anchor = timeline.getStateAtTurn(liveEndTurn);
      extension = anchor ? new Timeline(anchor, MAX_CHECKPOINT_TURN - liveEndTurn + 1) : null;
    }
    return extension?.getStateAtTurn(turn) ?? null;
  };
}

function addPlanetStateToCounts(totals: BuildLogMetricCounts, state: PlanetState): void {
  const c = state.completedCounts ?? {};
  const fighter = c.fighter ?? 0;
  const bomber = c.bomber ?? 0;
  const frigate = c.frigate ?? 0;

  totals.fighter += fighter;
  totals.bomber += bomber;
  totals.frigate += frigate;
  totals.lightCombat += fighter + bomber + frigate;
  totals.destroyer += c.destroyer ?? 0;
  totals.cruiser += c.cruiser ?? 0;
  totals.battleship += c.battleship ?? 0;
  totals.outpostShip += c.outpost_ship ?? 0;
  totals.colonyShip += c.colonization_ship ?? 0;
  totals.colony += c.colony ?? 0;
  totals.metropolis += c.metropolis ?? 0;
  totals.invasionShip += c.invasion_ship ?? 0;
  totals.soldiers += state.population.soldiers ?? 0;
}

function collectPlanetMilestones(
  finalState: PlanetState,
  milestones: BuildLogMilestones,
): { producedShip: boolean; producedSoldier: boolean } {
  const defs = getDefs();
  let producedShip = false;
  let producedSoldier = false;
  const lanes = [finalState.lanes.building, finalState.lanes.ship, finalState.lanes.colonist];

  for (const lane of lanes) {
    for (const item of lane.completionHistory) {
      if (item.isWait || item.itemId === '__wait__' || item.completionTurn === undefined) continue;
      const turn = item.completionTurn;
      const def = defs[item.itemId];

      if (def?.type === 'ship') producedShip = true;
      if (def?.colonistKind === 'soldier') {
        producedSoldier = true;
        milestones.soldiers = minTurn(milestones.soldiers, turn);
      }

      if (LIGHT_COMBAT_IDS.has(item.itemId)) {
        milestones.lightCombat = minTurn(milestones.lightCombat, turn);
      }
      const key = MILESTONE_ITEM_MAP[item.itemId];
      if (key) milestones[key] = minTurn(milestones[key], turn);
    }
  }

  return { producedShip, producedSoldier };
}

function makeSnapshot(turn: number, state: PlanetState): BuildLogSnapshot {
  return {
    turn,
    stocks: { ...state.stocks },
    population: extractPopulation(state),
    ships: extractShips(state),
    structures: extractStructures(state),
  };
}

/** Extract milestones, checkpoint totals (T200/250/300/350), and snapshots from GameState. */
export function extractBuildLog(gameState: GameState): BuildLogExtraction {
  const home = gameState.planets.get(HOMEWORLD_ID);
  if (!home?.timeline) {
    return {
      qualifies: false,
      milestones: emptyMilestones(),
      totalsByTurn: emptyTotalsByTurn(),
      homeworldFinal: {
        stocks: emptyStocks(),
        population: { workersTotal: 0, soldiers: 0, scientists: 0 },
      },
      ships: {},
      snapshots: [],
    };
  }

  const milestones = emptyMilestones();
  const totalsByTurn = emptyTotalsByTurn();
  let producedShip = false;
  let producedSoldier = false;

  for (const planet of gameState.planets.values()) {
    const resolve = buildPlanetTurnResolver(planet);
    for (const turn of CHECKPOINT_TURNS) {
      const stateAtCheckpoint = resolve(turn);
      if (stateAtCheckpoint) addPlanetStateToCounts(totalsByTurn[turn as CheckpointTurn], stateAtCheckpoint);
    }

    const endState = resolve(MAX_CHECKPOINT_TURN);
    if (endState) {
      const flags = collectPlanetMilestones(endState, milestones);
      if (flags.producedShip) producedShip = true;
      if (flags.producedSoldier) producedSoldier = true;
    }
  }

  milestones.firstOutpostShipTurn = milestones.outpostShip;
  milestones.firstSoldierTurn = milestones.soldiers;

  const startTurn = home.startTurn;
  const homeEndTurn = startTurn + home.timeline.getTotalTurns() - 1;
  const snapshots: BuildLogSnapshot[] = [];
  for (let turn = startTurn; turn <= homeEndTurn; turn++) {
    if (turn % SNAPSHOT_INTERVAL !== 0) continue;
    const state = home.timeline.getStateAtTurn(turn);
    if (state) snapshots.push(makeSnapshot(turn, state));
  }

  const homeFinal = home.timeline.getStateAtTurn(homeEndTurn) ?? home;
  const qualifies =
    producedShip ||
    producedSoldier ||
    milestones.colony !== null ||
    milestones.metropolis !== null;

  return {
    qualifies,
    milestones,
    totalsByTurn,
    homeworldFinal: {
      stocks: { ...homeFinal.stocks },
      population: extractPopulation(homeFinal),
    },
    ships: extractShips(homeFinal),
    snapshots,
  };
}
