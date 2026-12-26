/**
 * Immutable declarative BuildPlan schema (v5).
 * Represents pure user intent — separate from derived simulation timelines.
 */

import type { PlanetConfig } from '../game/gameState';
import type { TransportCargo, TransportShipId } from '../constants/transport';

export type PlanLaneId = 'building' | 'ship' | 'colonist';

export type PlanLaneEntry =
  | { kind: 'item'; itemId: string; quantity: number; allowShortfall?: boolean }
  | { kind: 'wait'; turns: number }
  | { kind: 'demolish'; targetId: string };

export type PlanResearchEntry =
  | { kind: 'research'; itemId: string }
  | { kind: 'wait'; turns: number };

export interface PlanetPlan {
  id: string;
  config: PlanetConfig;
  lanes: Record<PlanLaneId, PlanLaneEntry[]>;
}

export interface PlanFlight {
  id: string;
  sourcePlanetIndex: number;
  destPlanetIndex: number;
  shipId: TransportShipId;
  shipCount: number;
  departureTurn: number;
  travelTicks: number;
  cargo: TransportCargo;
}

export interface PlanShareMetadata {
  name: string;
  author: string;
  sharedAt: string;
}

export interface BuildPlan {
  schemaVersion: 5;
  planets: PlanetPlan[];
  research: PlanResearchEntry[];
  flights: PlanFlight[];
  share?: PlanShareMetadata | null;
}

export const PLAN_LANE_IDS: readonly PlanLaneId[] = ['building', 'ship', 'colonist'] as const;
