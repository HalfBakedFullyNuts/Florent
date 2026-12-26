/**
 * Unified world-level simulation types.
 * Models all planets, global research, and inter-planet flights in one deterministic timeline.
 */

import type { LaneState, PlanetState } from '../engine/types';

export interface WorldResearchSnapshot {
  turn: number;
  stock: number;
  outputPerTurn: number;
  lane: LaneState;
  completed: string[];
  planetLimit: number;
  queueLength: number;
}

export interface WorldTurnSnapshot {
  turn: number;
  planets: Map<string, PlanetState>;
  research: WorldResearchSnapshot;
}

export interface WorldTimeline {
  totalTurns: number;
  maxWorldTurn: number;
  /** Per-planet snapshots indexed by planetId -> (worldTurn -> PlanetState). */
  planetStates: Map<string, Map<number, PlanetState>>;
  /** Global research snapshots indexed by worldTurn -> WorldResearchSnapshot. */
  researchStates: Map<number, WorldResearchSnapshot>;
  /** Exact world turn each research ID completed. */
  researchCompletionTurns: Map<string, number>;
}
