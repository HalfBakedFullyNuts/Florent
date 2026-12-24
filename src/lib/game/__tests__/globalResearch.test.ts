import { describe, expect, test, afterEach } from 'vitest';
import {
  createInitialGameState,
  addPlanet,
  getLocalResearchGateForItem,
  refreshLocalResearchGates,
  type ExtendedPlanetState,
} from '../gameState';
import {
  getGlobalResearchAtTurn,
  getGlobalResearchLaneView,
  getEarliestPlanetStartTurn,
  getPlanetLimitAtTurn,
  getResearchCompletionTurns,
  cancelGlobalResearch,
  queueGlobalResearch,
  queueGlobalResearchWait,
  reorderGlobalResearch,
} from '../globalResearch';
import { GameController } from '../commands';
import { Timeline } from '../state';
import { CommandHistory, replayCommands } from '../urlState';
import { createStandardStart } from '../../sim/defs/seed';
import { loadGameData } from '../../sim/defs/adapter';
import { setDefsCatalog } from '../../sim/engine/defsRegistry';
import type { ItemDefinition } from '../../sim/engine/types';
import gameDataRaw from '../game_data.json';

function refreshTimeline(gameState: ReturnType<typeof createInitialGameState>, planetId: string) {
  const planet = gameState.planets.get(planetId)!;
  planet.timeline = new Timeline(planet);
}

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

function makeDef(overrides: Partial<ItemDefinition> & Pick<ItemDefinition, 'id' | 'name'>): ItemDefinition {
  return {
    id: overrides.id,
    name: overrides.name,
    lane: overrides.lane ?? 'building',
    type: overrides.type ?? 'structure',
    tier: overrides.tier ?? 1,
    durationTurns: overrides.durationTurns ?? 1,
    costsPerUnit: overrides.costsPerUnit ?? zeroCosts,
    effectsOnComplete: overrides.effectsOnComplete ?? {},
    upkeepPerUnit: overrides.upkeepPerUnit ?? zeroUpkeep,
    isAbundanceScaled: overrides.isAbundanceScaled ?? false,
    prerequisites: overrides.prerequisites ?? [],
    unique: overrides.unique,
  };
}

function createLocalResearchGateDefs(): Record<string, ItemDefinition> {
  return {
    outpost: makeDef({ id: 'outpost', name: 'Outpost' }),
    metal_mine: makeDef({ id: 'metal_mine', name: 'Metal Mine' }),
    mineral_extractor: makeDef({ id: 'mineral_extractor', name: 'Mineral Extractor' }),
    farm: makeDef({ id: 'farm', name: 'Farm' }),
    solar_generator: makeDef({ id: 'solar_generator', name: 'Solar Generator' }),
    fleet_technology: makeDef({
      id: 'fleet_technology',
      name: 'Fleet Technology',
      lane: 'research',
      unique: true,
    }),
    advanced_structure: makeDef({
      id: 'advanced_structure',
      name: 'Advanced Structure',
      durationTurns: 3,
      prerequisites: ['fleet_technology'],
    }),
  };
}

describe('global research', () => {
  // Tests may swap the catalog for custom defs — always restore the real one
  // afterwards so later tests see the production data.
  afterEach(() => {
    setDefsCatalog(loadGameData(gameDataRaw as any));
  });

  test('homeworld starts with 250 scientists and the research pool with 100 RP', () => {
    const gameState = createInitialGameState();

    expect(gameState.planets.get('planet-1')!.population.scientists).toBe(250);
    expect(gameState.globalResearch.stock).toBe(100);
    expect(getGlobalResearchAtTurn(gameState, 1).stock).toBe(100);
    expect(getGlobalResearchAtTurn(gameState, 2).stock).toBe(350);
  });

  test('colonies start without scientists', () => {
    const gameState = addPlanet(createInitialGameState(), {
      name: 'Colony',
      startTurn: 1,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    });

    expect(gameState.planets.get('planet-2')!.population.scientists).toBe(0);
  });

  test('banks RP globally from scientists without changing local planet RP', () => {
    const gameState = createInitialGameState();
    gameState.globalResearch.stock = 0; // isolate scientist accrual from the starting RP
    const planet = gameState.planets.get('planet-1')!;
    planet.population.scientists = 10;
    refreshTimeline(gameState, 'planet-1');

    const localBefore = planet.stocks.research_points;
    const global = getGlobalResearchAtTurn(gameState, 5);

    expect(global.stock).toBe(40);
    expect(planet.stocks.research_points).toBe(localBefore);
  });

  test('ignores scientists on planets before their start turn', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 0; // isolate scientist accrual from the starting RP
    const homeworld = gameState.planets.get('planet-1')!;
    homeworld.population.scientists = 10;
    refreshTimeline(gameState, 'planet-1');

    gameState = addPlanet(gameState, {
      name: 'Late Colony',
      startTurn: 10,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    });
    const colony = gameState.planets.get('planet-2')!;
    colony.population.scientists = 5;
    refreshTimeline(gameState, 'planet-2');

    expect(getGlobalResearchAtTurn(gameState, 9).stock).toBe(80);
    expect(getGlobalResearchAtTurn(gameState, 10).stock).toBe(90);
    expect(getGlobalResearchAtTurn(gameState, 11).stock).toBe(105);
  });

  test('research lane view is independent of active planet', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 1000;
    gameState = addPlanet(gameState, {
      name: 'Mars',
      startTurn: 1,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    });
    gameState = queueGlobalResearch(gameState, 'planet_management');

    const earthView = getGlobalResearchLaneView({ ...gameState, currentPlanetId: 'planet-1' }, 1);
    const marsView = getGlobalResearchLaneView({ ...gameState, currentPlanetId: 'planet-2' }, 1);

    expect(marsView).toEqual(earthView);
  });

  test('research lane view uses actual RP-gated start turns before navigation catches up', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 0; // isolate scientist accrual from the starting RP
    const planet = gameState.planets.get('planet-1')!;
    planet.population.scientists = 1;
    refreshTimeline(gameState, 'planet-1');

    gameState = queueGlobalResearch(gameState, 'planet_management');

    const earlyEntry = getGlobalResearchLaneView(gameState, 1).entries.find(
      (entry) => entry.itemId === 'planet_management'
    )!;
    const laterEntry = getGlobalResearchLaneView(gameState, 50).entries.find(
      (entry) => entry.itemId === 'planet_management'
    )!;
    const clickedEntry = getGlobalResearchLaneView(gameState, earlyEntry.completionTurn!).entries.find(
      (entry) => entry.itemId === 'planet_management'
    )!;

    expect(earlyEntry.startTurn).toBe(101);
    expect(earlyEntry.completionTurn).toBe(114);
    expect(laterEntry.startTurn).toBe(earlyEntry.startTurn);
    expect(laterEntry.completionTurn).toBe(earlyEntry.completionTurn);
    expect(clickedEntry.startTurn).toBe(earlyEntry.startTurn);
    expect(clickedEntry.completionTurn).toBe(earlyEntry.completionTurn);
  });

  test('research completion planning can project beyond the visible simulator limit', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 0; // isolate scientist accrual from the starting RP
    const planet = gameState.planets.get('planet-1')!;
    planet.population.scientists = 1;
    refreshTimeline(gameState, 'planet-1');
    gameState.globalResearch.completed = ['fleet_technology'];

    gameState = queueGlobalResearch(gameState, 'merchant_research');

    const entry = getGlobalResearchLaneView(gameState, 1).entries.find(
      (item) => item.itemId === 'merchant_research'
    )!;
    const completions = getResearchCompletionTurns(gameState);

    expect(entry.startTurn).toBe(10001);
    expect(entry.completionTurn).toBe(10028);
    expect(entry.completionTurn).toBeGreaterThan(200);
    expect(completions.get('merchant_research')).toBe(10028);
  });

  test('PL research raises the planet limit on its completion turn', () => {
    let gameState = createInitialGameState();
    for (let i = 0; i < 5; i++) {
      gameState = addPlanet(gameState, {
        name: `Colony ${i + 1}`,
        startTurn: 1,
        abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
        space: { groundCap: 60, orbitalCap: 40 },
      });
    }

    // The base limit is 6, so pl_8 is the first research that raises it.
    gameState.globalResearch.completed = ['planet_management'];
    gameState.globalResearch.stock = 1000;
    gameState = queueGlobalResearch(gameState, 'pl_8');

    expect(getPlanetLimitAtTurn(gameState, 13)).toBe(6);
    expect(() => addPlanet(gameState, {
      name: 'Too Early',
      startTurn: 13,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    })).toThrow('Maximum planet limit reached');

    expect(getPlanetLimitAtTurn(gameState, 14)).toBe(8);
    const expanded = addPlanet(gameState, {
      name: 'Allowed',
      startTurn: 14,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    });
    expect(expanded.planets.size).toBe(7);
  });

  test('queue length starts at 4 and rises when QL research completes', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.completed = ['planet_management'];
    gameState.globalResearch.stock = 10000;
    gameState = queueGlobalResearch(gameState, 'ql_5');

    expect(getGlobalResearchAtTurn(gameState, 1).queueLength).toBe(4);
    expect(getGlobalResearchAtTurn(gameState, 13).queueLength).toBe(4);
    expect(getGlobalResearchAtTurn(gameState, 14).queueLength).toBe(5);
  });

  test('planet start lookup returns null when no PL unlock is scheduled', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 1000;
    gameState = queueGlobalResearch(gameState, 'fleet_technology');

    expect(getEarliestPlanetStartTurn(gameState, 6, 1)).toBe(1);
    expect(getEarliestPlanetStartTurn(gameState, 7, 1)).toBeNull();
  });

  test('earliest planet start uses scheduled PL completion milestones', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.completed = ['planet_management'];
    gameState.globalResearch.stock = 1000;
    gameState = queueGlobalResearch(gameState, 'pl_8');

    expect(getPlanetLimitAtTurn(gameState, 13)).toBe(6);
    expect(getPlanetLimitAtTurn(gameState, 14)).toBe(8);
    expect(getEarliestPlanetStartTurn(gameState, 7, 1)).toBe(14);
    expect(getEarliestPlanetStartTurn(gameState, 8, 25)).toBe(25);
  });

  test('blocked PL research does not scan to the planning ceiling', () => {
    const gameState = createInitialGameState();
    gameState.globalResearch.lane.pendingQueue.push({
      id: 'blocked-pl',
      itemId: 'pl_8',
      status: 'pending',
      quantity: 1,
      turnsRemaining: 24,
      queuedTurn: 1,
    });

    expect(getEarliestPlanetStartTurn(gameState, 7, 1)).toBeNull();
  });

  test('research reorder rejects moving dependencies before prerequisites', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.completed = ['planet_management'];
    gameState.globalResearch.stock = 3000;
    gameState = queueGlobalResearch(gameState, 'pl_8');
    gameState = queueGlobalResearch(gameState, 'pl_10');

    const originalOrder = gameState.globalResearch.lane.pendingQueue.map((item) => item.itemId);
    const pl10 = gameState.globalResearch.lane.pendingQueue[1];
    const reordered = reorderGlobalResearch(gameState, pl10.id, 0);

    expect(reordered).toBe(gameState);
    expect(reordered.globalResearch.lane.pendingQueue.map((item) => item.itemId)).toEqual(originalOrder);
  });

  test('invalid research order fails fast without projecting an unlock', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 1000;
    gameState = queueGlobalResearch(gameState, 'planet_management');
    gameState = queueGlobalResearch(gameState, 'pl_8');
    gameState.globalResearch.lane.pendingQueue.reverse();

    expect(getEarliestPlanetStartTurn(gameState, 7, 1)).toBeNull();
    const laneView = getGlobalResearchLaneView(gameState, 1);
    expect(laneView.entries.find((entry) => entry.itemId === 'pl_8')?.startTurn).toBeUndefined();
  });

  test('blocked front research stalls the lane while global RP keeps accruing', () => {
    let gameState = createInitialGameState();
    gameState.globalResearch.stock = 0; // isolate scientist accrual from the starting RP
    const planet = gameState.planets.get('planet-1')!;
    planet.population.scientists = 10;
    refreshTimeline(gameState, 'planet-1');

    gameState = queueGlobalResearch(gameState, 'planet_management');
    gameState = queueGlobalResearch(gameState, 'pl_8');
    const planetManagement = gameState.globalResearch.lane.pendingQueue.find(
      (item) => item.itemId === 'planet_management'
    )!;
    gameState = cancelGlobalResearch(gameState, planetManagement.id);

    const turn5 = getGlobalResearchAtTurn(gameState, 5);
    const turn50 = getGlobalResearchAtTurn(gameState, 50);

    expect(turn5.stock).toBe(40);
    expect(turn50.stock).toBe(490);
    expect(turn50.completed).not.toContain('pl_8');
    expect(turn50.lane.pendingQueue[0]?.itemId).toBe('pl_8');
    expect(turn50.lane.active).toBeNull();
  });

  test('local queued items revalidate scheduled research after global research is cancelled', () => {
    // Merge custom defs into a copy of the real catalog WITHOUT shadowing
    // real entries (engine lookups resolve through the shared registry).
    const defs = { ...loadGameData(gameDataRaw as any) };
    for (const [id, def] of Object.entries(createLocalResearchGateDefs())) {
      if (!defs[id]) defs[id] = def;
    }
    setDefsCatalog(defs);
    let gameState = createInitialGameState();
    const planet = createStandardStart(defs) as ExtendedPlanetState;
    planet.id = 'planet-1';
    planet.name = 'Homeworld';
    planet.startTurn = 1;
    planet.timeline = new Timeline(planet);
    gameState = {
      ...gameState,
      planets: new Map([['planet-1', planet]]),
      globalResearch: {
        ...gameState.globalResearch,
        stock: 1000,
      },
    };

    gameState = queueGlobalResearch(gameState, 'fleet_technology', 'research-fleet');
    const researchGate = getLocalResearchGateForItem(gameState, 'advanced_structure', 1, defs);
    expect(researchGate.scheduledResearch).toEqual(['fleet_technology']);

    const controller = new GameController(planet, planet.timeline);
    const result = controller.queueItem(1, 'advanced_structure', 1, {
      preserveId: 'local-advanced',
      completedResearch: researchGate.completedResearch,
      scheduledResearch: researchGate.scheduledResearch,
      blockedResearch: researchGate.blockedResearch,
      minStartTurn: researchGate.minStartTurn,
    });
    expect(result.success).toBe(true);

    const queuedPlanet = controller.getStateAtTurn(1)! as ExtendedPlanetState;
    queuedPlanet.id = planet.id;
    queuedPlanet.name = planet.name;
    queuedPlanet.startTurn = planet.startTurn;
    queuedPlanet.timeline = planet.timeline;
    gameState = {
      ...gameState,
      planets: new Map([['planet-1', queuedPlanet]]),
    };

    gameState = refreshLocalResearchGates(cancelGlobalResearch(gameState, 'research-fleet'));
    const refreshedStart = gameState.planets.get('planet-1')!.timeline!.getStateAtTurn(1)!;
    const pending = refreshedStart.lanes.building.pendingQueue[0];

    expect(pending.itemId).toBe('advanced_structure');
    expect(pending.blockedResearch).toEqual(['fleet_technology']);
    expect(pending.scheduledResearch).toBeUndefined();
    expect(gameState.planets.get('planet-1')!.timeline!.getStateAtTurn(30)?.lanes.building.active).toBeNull();
  });

  test('URL replay restores global research queue, wait, cancel, and reorder commands', () => {
    let gameState = createInitialGameState();
    const commandHistory = new CommandHistory();

    gameState = queueGlobalResearch(gameState, 'planet_management');
    const planetManagement = gameState.globalResearch.lane.pendingQueue[0];
    commandHistory.recordQueueResearch('planet_management', planetManagement.id);

    gameState = queueGlobalResearchWait(gameState, 3);
    const wait = gameState.globalResearch.lane.pendingQueue[1];
    commandHistory.recordQueueResearchWait(3, wait.id);

    gameState = queueGlobalResearch(gameState, 'resource_collection');
    const resourceCollection = gameState.globalResearch.lane.pendingQueue[2];
    commandHistory.recordQueueResearch('resource_collection', resourceCollection.id);

    gameState = reorderGlobalResearch(gameState, resourceCollection.id, 0);
    commandHistory.recordReorder(0, 'research', resourceCollection.id, 0);

    gameState = cancelGlobalResearch(gameState, planetManagement.id);
    commandHistory.recordCancel(0, 'research', planetManagement.id);

    const replayed = replayCommands(createInitialGameState(), commandHistory.getCommands());
    expect(replayed.globalResearch.lane.pendingQueue.map((item) => item.itemId)).toEqual([
      'resource_collection',
      '__wait__',
    ]);
    expect(replayed.globalResearch.lane.pendingQueue[1].turnsRemaining).toBe(3);
  });

  test('URL replay restores planet lane waits and wait reorders', () => {
    const gameState = createInitialGameState();
    const commandHistory = new CommandHistory();
    const planet = gameState.planets.get('planet-1')!;
    const controller = new GameController(planet, planet.timeline);

    const solar = controller.queueItem(1, 'solar_generator', 1);
    expect(solar.success).toBe(true);
    commandHistory.recordQueue(0, 'solar_generator', 1, solar.itemId!);

    const wait = controller.queueWaitItem(1, 'building', 5, false);
    expect(wait.success).toBe(true);
    commandHistory.recordQueueWait(0, 'building', 5, wait.itemId!);

    const farm = controller.queueItem(1, 'farm', 1);
    expect(farm.success).toBe(true);
    commandHistory.recordQueue(0, 'farm', 1, farm.itemId!);

    const reorder = controller.reorderQueueItem(1, 'building', wait.itemId!, 1);
    expect(reorder.success).toBe(true);
    commandHistory.recordReorder(0, 'building', wait.itemId!, 1);

    const replayed = replayCommands(createInitialGameState(), commandHistory.getCommands());
    const lane = replayed.planets.get('planet-1')!.timeline!.getStateAtTurn(1)!.lanes.building;

    expect(lane.active?.itemId).toBe('solar_generator');
    expect(lane.pendingQueue.map((item) => item.itemId)).toEqual(['farm', '__wait__']);
    expect(lane.pendingQueue[1].turnsRemaining).toBe(5);
    expect(lane.pendingQueue[1].isWait).toBe(true);
  });

  test('URL replay restores edited planet configuration', () => {
    const commandHistory = new CommandHistory();

    const initialConfig = {
      name: 'Mars',
      startTurn: 5,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    };
    commandHistory.recordAddPlanet(initialConfig);

    const editedConfig = {
      name: 'Mars Prime',
      startTurn: 12,
      abundance: { metal: 1.2, mineral: 0.8, food: 1, energy: 1.1, research_points: 1 },
      space: { groundCap: 70, orbitalCap: 50 },
    };
    commandHistory.recordEditPlanet(1, editedConfig);

    const replayed = replayCommands(createInitialGameState(), commandHistory.getCommands());
    const edited = replayed.planets.get('planet-2')!;

    expect(edited.name).toBe('Mars Prime');
    expect(edited.startTurn).toBe(12);
    expect(edited.abundance.metal).toBe(1.2);
    expect(edited.space.groundCap).toBe(70);
  });
});
