/**
 * Types for Florent's write-only build-list QC log.
 * No IP address or location fields are collected.
 */

export type CheckpointTurn = 200 | 250 | 300 | 350;

export const CHECKPOINT_TURNS: readonly CheckpointTurn[] = [200, 250, 300, 350];

export interface BuildLogStocks {
  metal: number;
  mineral: number;
  food: number;
  energy: number;
  research_points: number;
}

export interface BuildLogPopulation {
  workersTotal: number;
  soldiers: number;
  scientists: number;
}

export interface BuildLogSnapshot {
  turn: number;
  stocks: BuildLogStocks;
  population: BuildLogPopulation;
  ships: Record<string, number>;
  structures: Record<string, number>;
}

/** First completion turn (across all planets, beyond starters) for each tracked category. */
export interface BuildLogMilestones {
  /** Alias for outpostShip (kept for backward compatibility). */
  firstOutpostShipTurn: number | null;
  /** Alias for soldiers (kept for backward compatibility). */
  firstSoldierTurn: number | null;
  /** Earliest turn completing any of fighter, bomber, or frigate. */
  lightCombat: number | null;
  fighter: number | null;
  bomber: number | null;
  frigate: number | null;
  destroyer: number | null;
  cruiser: number | null;
  battleship: number | null;
  outpostShip: number | null;
  colonyShip: number | null;
  colony: number | null;
  metropolis: number | null;
  invasionShip: number | null;
  soldiers: number | null;
}

/** Total owned count across all planets for each tracked category at a checkpoint turn. */
export interface BuildLogMetricCounts {
  lightCombat: number;
  fighter: number;
  bomber: number;
  frigate: number;
  destroyer: number;
  cruiser: number;
  battleship: number;
  outpostShip: number;
  colonyShip: number;
  colony: number;
  metropolis: number;
  invasionShip: number;
  soldiers: number;
}

export type BuildLogTotalsByTurn = Record<CheckpointTurn, BuildLogMetricCounts>;

export interface BuildLogExtraction {
  /** True when the list produces a ship, soldier, colony, or metropolis. */
  qualifies: boolean;
  milestones: BuildLogMilestones;
  totalsByTurn: BuildLogTotalsByTurn;
  homeworldFinal: {
    stocks: BuildLogStocks;
    population: BuildLogPopulation;
  };
  ships: Record<string, number>;
  snapshots: BuildLogSnapshot[];
}

export interface BuildLogPayload {
  /** Stable FNV-1a hash of the encoded build code. */
  id: string;
  /** Encoded plan state code. */
  code: string;
  name?: string;
  author?: string;
  appVersion?: string;
  metrics: BuildLogExtraction;
}
