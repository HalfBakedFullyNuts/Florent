/**
 * Trade route types, cargo ship capacities, and pure validation helpers.
 * Uses direct one-way travel time in ticks between two planets.
 */

import gameDataJson from './game_data.json';

export interface CargoCapacity {
  metal: number;
  mineral: number;
  /** Energy and food share this cargo pool. */
  shared_pool: number;
}

export type TradeCargo = Record<'metal' | 'mineral' | 'food' | 'energy', number>;

export interface TradeRoute {
  id: string;
  shipId: string;
  sourcePlanetId: string;
  destinationPlanetId: string;
  departureTurn: number;
  /** One-way travel duration in ticks between source and destination. */
  travelTicks: number;
  arrivalTurn: number;
  cargo: TradeCargo;
  cancelled: boolean;
}

export interface CreateTradeRouteParams {
  shipId: string;
  sourcePlanetId: string;
  destinationPlanetId: string;
  departureTurn: number;
  /** One-way travel duration in ticks (>= 1). */
  travelTicks: number;
  cargo: TradeCargo;
}

export type TradeRouteStatus = 'scheduled' | 'in_transit' | 'delivered' | 'cancelled';

export interface CargoValidationResult {
  valid: boolean;
  errors: string[];
}

export const TRADE_SHIP_IDS: readonly string[] = ['freighter', 'merchant', 'trader'];
export const DEFAULT_TRADE_TRAVEL_TICKS = 16;
export const MIN_TRADE_TRAVEL_TICKS = 1;
export const TIMELINE_LENGTH = 200;

interface RawUnitDef {
  id: string;
  cargo_capacity?: CargoCapacity;
}

const rawUnits: readonly RawUnitDef[] = (gameDataJson as { units?: RawUnitDef[] }).units ?? [];

/** Look up cargo capacity from game_data.json for a cargo ship id. */
export function getCargoCapacity(shipId: string): CargoCapacity | null {
  if (!shipId) return null;
  const unit = rawUnits.find((entry) => entry.id === shipId);
  return unit?.cargo_capacity ?? null;
}

/** Validate a user-entered one-way travel duration in ticks. */
export function validateTravelTicks(travelTicks: number): string | null {
  if (!Number.isFinite(travelTicks) || !Number.isInteger(travelTicks)) {
    return 'Travel time must be a whole number of ticks';
  }
  if (travelTicks < MIN_TRADE_TRAVEL_TICKS) {
    return `Travel time must be at least ${MIN_TRADE_TRAVEL_TICKS} tick`;
  }
  return null;
}

/** Compute arrival turn from departure turn and one-way travel ticks. */
export function computeArrivalTurn(departureTurn: number, travelTicks: number): number {
  const safeDeparture = Math.max(1, Math.floor(departureTurn));
  const safeTicks = Math.max(MIN_TRADE_TRAVEL_TICKS, Math.floor(travelTicks));
  return safeDeparture + safeTicks;
}

/** Derive route status relative to the currently viewed turn. */
export function getTradeRouteStatus(route: TradeRoute, viewTurn: number): TradeRouteStatus {
  if (route.cancelled) return 'cancelled';
  if (viewTurn < route.departureTurn) return 'scheduled';
  if (viewTurn < route.arrivalTurn) return 'in_transit';
  return 'delivered';
}

/**
 * Suggest a one-way travel time for a planet pair using the latest active route
 * between those two planets (in either direction), or the default fallback.
 */
export function getDefaultTravelTicksForPair(
  routes: readonly TradeRoute[],
  planetA: string,
  planetB: string,
  fallback: number = DEFAULT_TRADE_TRAVEL_TICKS,
): number {
  if (!planetA || !planetB || planetA === planetB) return fallback;
  for (let i = routes.length - 1; i >= 0; i--) {
    const route = routes[i];
    if (route.cancelled) continue;
    const samePair =
      (route.sourcePlanetId === planetA && route.destinationPlanetId === planetB) ||
      (route.sourcePlanetId === planetB && route.destinationPlanetId === planetA);
    if (samePair) return route.travelTicks;
  }
  return fallback;
}

/** Validate cargo amounts against the selected ship's per-resource and shared limits. */
export function validateCargo(cargo: TradeCargo, capacity: CargoCapacity): CargoValidationResult {
  const errors: string[] = [];

  if (cargo.metal < 0 || cargo.mineral < 0 || cargo.food < 0 || cargo.energy < 0) {
    errors.push('Cargo values cannot be negative');
  }

  const total = cargo.metal + cargo.mineral + cargo.food + cargo.energy;
  if (total === 0) {
    errors.push('Cargo is empty');
    return { valid: false, errors };
  }

  if (cargo.metal > capacity.metal) {
    errors.push(`Metal cargo (${cargo.metal.toLocaleString()}) exceeds ship limit (${capacity.metal.toLocaleString()})`);
  }
  if (cargo.mineral > capacity.mineral) {
    errors.push(`Mineral cargo (${cargo.mineral.toLocaleString()}) exceeds ship limit (${capacity.mineral.toLocaleString()})`);
  }

  const sharedUsed = cargo.food + cargo.energy;
  if (sharedUsed > capacity.shared_pool) {
    errors.push(
      `Shared pool (food ${cargo.food.toLocaleString()} + energy ${cargo.energy.toLocaleString()} = ${sharedUsed.toLocaleString()}) exceeds ship limit (${capacity.shared_pool.toLocaleString()})`,
    );
  }

  return { valid: errors.length === 0, errors };
}
