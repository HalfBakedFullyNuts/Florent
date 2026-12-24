/**
 * Initial planet state factory
 * Creates initial PlanetState with specified starting conditions
 */

import type { PlanetState, ItemDefinition } from '../engine/types';
import {
  STARTING_STATE,
  HOMEWORLD_STARTING_SCIENTISTS,
  HOMEWORLD_STARTING_SOLDIERS,
  STARTING_PLANET_LIMIT,
} from '../rules/constants';

export interface SeedConfig {
  stocks?: {
    metal?: number;
    mineral?: number;
    food?: number;
    energy?: number;
  };
  abundance?: {
    metal?: number;
    mineral?: number;
    food?: number;
    energy?: number;
  };
  population?: {
    workersTotal?: number;
    soldiers?: number;
    scientists?: number;
  };
  structures?: Record<string, number>; // structure_id -> count
  space?: {
    groundCap?: number;
    orbitalCap?: number;
  };
}

/**
 * Create initial planet state from definitions and configuration
 */
export function createInitialState(
  defs: Record<string, ItemDefinition>,
  config: SeedConfig = {}
): PlanetState {
  // Merge config with defaults
  const stocks = {
    metal: config.stocks?.metal ?? STARTING_STATE.stocks.metal,
    mineral: config.stocks?.mineral ?? STARTING_STATE.stocks.mineral,
    food: config.stocks?.food ?? STARTING_STATE.stocks.food,
    energy: config.stocks?.energy ?? STARTING_STATE.stocks.energy,
    research_points: 0, // Research points start at 0
  };

  const abundance = {
    metal: config.abundance?.metal ?? STARTING_STATE.abundance.metal,
    mineral: config.abundance?.mineral ?? STARTING_STATE.abundance.mineral,
    food: config.abundance?.food ?? STARTING_STATE.abundance.food,
    energy: config.abundance?.energy ?? STARTING_STATE.abundance.energy,
    research_points: 1.0, // RP doesn't use abundance but we need it in the record
  };

  const workersTotal = config.population?.workersTotal ?? STARTING_STATE.population.workersTotal;
  const soldiers = config.population?.soldiers ?? STARTING_STATE.population.soldiers;
  const scientists = config.population?.scientists ?? STARTING_STATE.population.scientists;

  // Calculate starting structures and their effects
  const structures = config.structures || {
    outpost: 1,
    metal_mine: 3,
    mineral_extractor: 3,
    farm: 1,
    solar_generator: 1,
  };

  const completedCounts: Record<string, number> = {};
  let housingWorkerCap = 0;
  let housingSoldierCap = 0;
  let housingScientistCap = 0;
  let spaceGroundCap = config.space?.groundCap ?? STARTING_STATE.space.groundCap;
  let spaceOrbitalCap = config.space?.orbitalCap ?? STARTING_STATE.space.orbitalCap;
  let groundUsed = 0;
  let orbitalUsed = 0;

  // Process starting structures
  for (const [structureId, count] of Object.entries(structures)) {
    const def = defs[structureId];
    if (!def) {
      console.warn(`Starting structure not found in definitions: ${structureId}`);
      continue;
    }

    completedCounts[structureId] = count;

    // Calculate space used (ground and orbital tracked separately)
    const groundPerUnit = def.costsPerUnit.space || 0;
    groundUsed += groundPerUnit * count;
    const orbitalPerUnit = def.costsPerUnit.space_orbital || 0;
    orbitalUsed += orbitalPerUnit * count;

    // Apply housing effects
    const effects = def.effectsOnComplete;
    if (effects) {
      housingWorkerCap += (effects.housing_worker_cap || 0) * count;
      housingSoldierCap += (effects.housing_soldier_cap || 0) * count;
      housingScientistCap += (effects.housing_scientist_cap || 0) * count;
      spaceGroundCap += (effects.space_ground_cap || 0) * count;
      spaceOrbitalCap += (effects.space_orbital_cap || 0) * count;
    }
  }

  // Create initial state
  const initialState: PlanetState = {
    currentTurn: 1,
    stocks,
    abundance,
    population: {
      workersTotal,
      workersIdle: workersTotal, // All workers start idle
      soldiers,
      scientists,
      busyByLane: {
        building: 0,
        ship: 0,
        colonist: 0,
        research: 0, // No workers reserved for research
      },
    },
    space: {
      groundUsed,
      groundCap: spaceGroundCap,
      orbitalUsed,
      orbitalCap: spaceOrbitalCap,
    },
    housing: {
      workerCap: housingWorkerCap,
      soldierCap: housingSoldierCap,
      scientistCap: housingScientistCap,
    },
    planetLimit: STARTING_PLANET_LIMIT,
    completedResearch: [], // No research completed initially
    lanes: {
      building: {
        pendingQueue: [],
        active: null,
        completionHistory: [],
        maxQueueDepth: 9999,
      },
      ship: {
        pendingQueue: [],
        active: null,
        completionHistory: [],
        maxQueueDepth: 9999,
      },
      colonist: {
        pendingQueue: [],
        active: null,
        completionHistory: [],
        maxQueueDepth: 9999,
      },
      research: {
        pendingQueue: [],
        active: null,
        completionHistory: [],
        maxQueueDepth: 9999,
      },
    },
    completedCounts,
    pendingColonistConversions: [],
  };

  return initialState;
}

/**
 * Create standard starting scenario
 */
export function createStandardStart(defs: Record<string, ItemDefinition>): PlanetState {
  const state = createInitialState(defs, {
    stocks: {
      metal: 30000,
      mineral: 20000,
      food: 1000,
      energy: 20000,
    },
    abundance: {
      metal: 1.0,
      mineral: 1.0,
      food: 1.0,
      energy: 1.0,
    },
    population: {
      workersTotal: 30000,
      soldiers: HOMEWORLD_STARTING_SOLDIERS,
      scientists: HOMEWORLD_STARTING_SCIENTISTS,
    },
    structures: {
      outpost: 1,
      metal_mine: 3,
      mineral_extractor: 3,
      farm: 1,
      solar_generator: 1,
      // Houses the homeworld's starting scientists
      research_lab: 1,
      spy_centre: 1,
      // Ships of the three starting fleets. Starting 1,000 soldiers are counted in homeworld
      // population; fleet worker cargo (5,000 workers) is not simulated until fleets have a model.
      outpost_ship: 1,
      scout: 1,
      freighter: 1,
      invasion_ship: 1,
    },
    space: {
      // 52 ground space free in-game: 64 minus the 12 the starting buildings use
      groundCap: 64,
      orbitalCap: 40,
    },
  });
  return state;
}

/**
 * Create minimal test scenario (just outpost)
 */
export function createMinimalStart(defs: Record<string, ItemDefinition>): PlanetState {
  return createInitialState(defs, {
    stocks: {
      metal: 10000,
      mineral: 10000,
      food: 500,
      energy: 0,
    },
    abundance: {
      metal: 1.0,
      mineral: 1.0,
      food: 1.0,
      energy: 1.0,
    },
    population: {
      workersTotal: 10000,
      soldiers: 0,
      scientists: 0,
    },
    structures: {
      outpost: 1,
    },
    space: {
      groundCap: 60,
      orbitalCap: 40,
    },
  });
}
