import { describe, test, expect } from 'vitest';
import { Timeline } from '../../game/state';
import { createInitialState } from '../../sim/defs/seed';
import { setDefsCatalog } from '../../sim/engine/defsRegistry';
import { GameController } from '../../game/commands';
import type { ItemDefinition } from '../../sim/engine/types';
import type { ExtendedPlanetState, GameState } from '../../game/gameState';
import { extractBuildLog } from '../extract';

const zeroCosts = {
  metal: 0,
  mineral: 0,
  food: 0,
  energy: 0,
  research_points: 0,
  workers: 0,
  space: 0,
  space_orbital: 0,
};

const zeroUpkeep = {
  metal: 0,
  mineral: 0,
  food: 0,
  energy: 0,
  research_points: 0,
};

function makeDef(
  overrides: Partial<ItemDefinition> & Pick<ItemDefinition, 'id' | 'name'>
): ItemDefinition {
  return {
    lane: 'building',
    type: 'structure',
    tier: 1,
    durationTurns: 4,
    costsPerUnit: zeroCosts,
    effectsOnComplete: {},
    upkeepPerUnit: zeroUpkeep,
    isAbundanceScaled: false,
    prerequisites: [],
    ...overrides,
  } as ItemDefinition;
}

function makeDefs(): Record<string, ItemDefinition> {
  return {
    test_ship: makeDef({
      id: 'test_ship',
      name: 'Test Ship',
      lane: 'ship',
      type: 'ship',
      durationTurns: 4,
    }),
    outpost_ship: makeDef({
      id: 'outpost_ship',
      name: 'Outpost Ship',
      lane: 'ship',
      type: 'ship',
      durationTurns: 16,
    }),
    fighter: makeDef({
      id: 'fighter',
      name: 'Fighter',
      lane: 'ship',
      type: 'ship',
      durationTurns: 3,
    }),
    cruiser: makeDef({
      id: 'cruiser',
      name: 'Cruiser',
      lane: 'ship',
      type: 'ship',
      durationTurns: 10,
    }),
    colonization_ship: makeDef({
      id: 'colonization_ship',
      name: 'Colonization Ship',
      lane: 'ship',
      type: 'ship',
      durationTurns: 5,
    }),
    invasion_ship: makeDef({
      id: 'invasion_ship',
      name: 'Invasion Ship',
      lane: 'ship',
      type: 'ship',
      durationTurns: 4,
    }),
    colony: makeDef({
      id: 'colony',
      name: 'Colony',
      lane: 'building',
      type: 'structure',
      durationTurns: 6,
    }),
    metropolis: makeDef({
      id: 'metropolis',
      name: 'Metropolis',
      lane: 'building',
      type: 'structure',
      durationTurns: 8,
    }),
    test_soldier: makeDef({
      id: 'test_soldier',
      name: 'Test Soldier',
      lane: 'colonist',
      type: 'soldier',
      colonistKind: 'soldier',
      durationTurns: 4,
      costsPerUnit: { ...zeroCosts, workers: 1 },
    }),
    test_structure: makeDef({
      id: 'test_structure',
      name: 'Test Structure',
      lane: 'building',
      type: 'structure',
    }),
  };
}

function makeGameState(): GameState {
  const defs = makeDefs();
  setDefsCatalog(defs);
  const home = createInitialState(defs, {
    structures: {},
    stocks: { metal: 100000, mineral: 100000, food: 100000, energy: 100000 },
    population: { workersTotal: 5000 },
  }) as ExtendedPlanetState;
  home.housing.soldierCap = 100;
  home.housing.workerCap = 10000;
  home.housing.scientistCap = 100;
  home.id = 'planet-1';
  home.name = 'Homeworld';
  home.startTurn = 1;
  home.timeline = new Timeline(home);
  return {
    planets: new Map([['planet-1', home]]),
    currentPlanetId: 'planet-1',
    globalResearch: {
      stock: 0,
      lane: { pendingQueue: [], active: null, completionHistory: [], maxQueueDepth: 9999 },
      completed: [],
    },
    nextPlanetId: 2,
    maxPlanets: 4,
    tradeRoutes: [],
    nextTradeRouteId: 1,
  };
}

function queue(gameState: GameState, itemId: string, quantity: number): void {
  const home = gameState.planets.get('planet-1')!;
  const controller = new GameController(home, home.timeline!);
  controller.queueItem(1, itemId, quantity, { force: true });
}

describe('extractBuildLog', () => {
  test('empty list does not qualify and records no milestones', () => {
    const gameState = makeGameState();
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(false);
    expect(result.milestones.firstSoldierTurn).toBeNull();
    expect(result.milestones.firstOutpostShipTurn).toBeNull();
    expect(result.snapshots.length).toBe(25);
  });

  test('producing a soldier qualifies and reports the first soldier turn', () => {
    const gameState = makeGameState();
    queue(gameState, 'test_soldier', 3);
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(true);
    expect(result.milestones.firstSoldierTurn).not.toBeNull();
    expect(result.milestones.firstSoldierTurn).toBeGreaterThan(0);
  });

  test('producing a ship qualifies without a soldier milestone', () => {
    const gameState = makeGameState();
    queue(gameState, 'test_ship', 2);
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(true);
    expect(result.milestones.firstSoldierTurn).toBeNull();
    expect(result.ships.test_ship).toBe(2);
  });

  test('a structure-only list does not qualify', () => {
    const gameState = makeGameState();
    queue(gameState, 'test_structure', 1);
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(false);
  });

  test('building an outpost ship reports the first outpost ship turn', () => {
    const gameState = makeGameState();
    queue(gameState, 'outpost_ship', 1);
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(true);
    expect(result.milestones.firstOutpostShipTurn).not.toBeNull();
    expect(result.milestones.firstOutpostShipTurn).toBeGreaterThan(0);
  });

  test('snapshots are recorded every 8 turns through the end', () => {
    const gameState = makeGameState();
    const result = extractBuildLog(gameState);
    expect(result.snapshots[0].turn).toBe(8);
    expect(result.snapshots[result.snapshots.length - 1].turn).toBe(200);
    expect(result.snapshots.length).toBe(25);
  });

  test('tracks light combat, capital ships, colony/metropolis, invasion, and T200/250/300/350 totals', () => {
    const gameState = makeGameState();
    const home = gameState.planets.get('planet-1')!;
    const controller = new GameController(home, home.timeline!);

    controller.queueItem(1, 'fighter', 4, { force: true });
    controller.queueItem(1, 'cruiser', 2, { force: true });
    controller.queueItem(1, 'colonization_ship', 1, { force: true });
    controller.queueItem(1, 'invasion_ship', 1, { force: true });
    controller.queueItem(1, 'colony', 1, { force: true });
    controller.queueItem(1, 'metropolis', 1, { force: true });
    controller.queueItem(1, 'test_soldier', 50, { force: true });
    // Push a second cruiser batch past turn 200 to verify T250/T300/T350 extension
    controller.queueWaitItem(1, 'ship', 210, false, { force: true });
    controller.queueItem(1, 'cruiser', 3, { force: true });

    const result = extractBuildLog(gameState);

    expect(result.qualifies).toBe(true);
    expect(result.milestones.lightCombat).toBe(result.milestones.fighter);
    expect(result.milestones.fighter).not.toBeNull();
    expect(result.milestones.cruiser).not.toBeNull();
    expect(result.milestones.colonyShip).not.toBeNull();
    expect(result.milestones.invasionShip).not.toBeNull();
    expect(result.milestones.colony).not.toBeNull();
    expect(result.milestones.metropolis).not.toBeNull();
    expect(result.milestones.soldiers).not.toBeNull();
    expect(result.milestones.destroyer).toBeNull();
    expect(result.milestones.battleship).toBeNull();

    expect(result.totalsByTurn[200].lightCombat).toBe(4);
    expect(result.totalsByTurn[200].cruiser).toBe(2);
    expect(result.totalsByTurn[200].colonyShip).toBe(1);
    expect(result.totalsByTurn[200].invasionShip).toBe(1);
    expect(result.totalsByTurn[200].colony).toBe(1);
    expect(result.totalsByTurn[200].metropolis).toBe(1);
    expect(result.totalsByTurn[200].soldiers).toBe(50);

    // Late cruiser batch finishes after turn 200 and appears in T250/T300/T350
    expect(result.totalsByTurn[250].cruiser).toBe(5);
    expect(result.totalsByTurn[300].cruiser).toBe(5);
    expect(result.totalsByTurn[350].cruiser).toBe(5);
  });

  test('building a colony qualifies even without ships or soldiers', () => {
    const gameState = makeGameState();
    queue(gameState, 'colony', 1);
    const result = extractBuildLog(gameState);
    expect(result.qualifies).toBe(true);
    expect(result.milestones.colony).not.toBeNull();
  });
});
