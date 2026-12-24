/**
 * Game rules and constants
 */

import type { ResourceId, LaneId } from '../engine/types';

// Worker growth mechanics
export const WORKER_GROWTH_BASE = 0.01; // 1% base growth per turn
export const BONUS_PER_FACILITY = 0.005; // 0.5% bonus per leisure centre or hospital

// Food consumption
export const FOOD_PER_WORKER = 0.002; // 200 food per 100k workers per turn

// Abundance scaling
export const ABUNDANCE_MIN = 0.0; // 0%
export const ABUNDANCE_MAX = 2.0; // 200%
export const ABUNDANCE_DEFAULT = 1.0; // 100%

// Resource types
export const RESOURCE_TYPES: readonly ResourceId[] = ['metal', 'mineral', 'food', 'energy', 'research_points'] as const;

// Lane order (critical for deterministic execution)
export const LANE_ORDER: readonly LaneId[] = ['building', 'ship', 'colonist', 'research'] as const;

// Starting state constants
export const STARTING_STATE = {
  stocks: {
    metal: 30000,
    mineral: 20000,
    food: 1000,
    energy: 0,
    research_points: 0,
  },
  abundance: {
    metal: 1.0,
    mineral: 1.0,
    food: 1.0,
    energy: 1.0,
    research_points: 1.0,
  },
  population: {
    workersTotal: 20000,
    workersIdle: 20000,
    soldiers: 0,
    scientists: 0,
  },
  space: {
    groundUsed: 8, // 3 metal mines + 3 mineral extractors + 1 farm + 1 solar generator
    groundCap: 60,
    orbitalUsed: 0,
    orbitalCap: 40,
  },
} as const;

// Homeworld-only starting bonuses (colonies start with 0 scientists and 0 soldiers)
export const HOMEWORLD_STARTING_SCIENTISTS = 250;
export const HOMEWORLD_STARTING_SOLDIERS = 1000;
export const STARTING_RESEARCH_POINTS = 100; // seeds the empire-wide research pool
export const STARTING_PLANET_LIMIT = 6; // planets allowed before any PL research
export const STARTING_QUEUE_LENGTH = 4; // QL4 is free; QL research raises it (display only)

// Colonist worker occupation rules
export const SOLDIER_WORKERS_OCCUPIED = 10; // Reserves 10 workers during training, converts 1 at completion
export const SCIENTIST_WORKERS_OCCUPIED = 20; // Reserves 20 workers during training, converts 1 at completion

// Growth facilities (for bonus calculation)
export const GROWTH_FACILITY_IDS = ['leisure_centre', 'hospital'] as const;
