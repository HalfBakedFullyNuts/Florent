import { describe, it, expect } from 'vitest';
import {
  computeArrivalTurn,
  getCargoCapacity,
  getDefaultTravelTicksForPair,
  getTradeRouteStatus,
  validateCargo,
  validateTravelTicks,
  type TradeRoute,
} from '../tradeRoutes';

describe('tradeRoutes pure helpers', () => {
  it('computes arrival turn as departureTurn + travelTicks', () => {
    expect(computeArrivalTurn(1, 1)).toBe(2);
    expect(computeArrivalTurn(10, 16)).toBe(26);
    expect(computeArrivalTurn(25, 7)).toBe(32);
  });

  it('validates positive whole-number one-way travel ticks', () => {
    expect(validateTravelTicks(1)).toBeNull();
    expect(validateTravelTicks(16)).toBeNull();
    expect(validateTravelTicks(0)).toMatch(/at least 1/i);
    expect(validateTravelTicks(-5)).toMatch(/at least 1/i);
    expect(validateTravelTicks(3.5)).toMatch(/whole number/i);
    expect(validateTravelTicks(Number.NaN)).toMatch(/whole number/i);
  });

  it('loads cargo capacities from game_data.json', () => {
    expect(getCargoCapacity('freighter')).toEqual({ metal: 120000, mineral: 80000, shared_pool: 40000 });
    expect(getCargoCapacity('merchant')).toEqual({ metal: 240000, mineral: 160000, shared_pool: 80000 });
    expect(getCargoCapacity('trader')).toEqual({ metal: 480000, mineral: 320000, shared_pool: 160000 });
    expect(getCargoCapacity('scout')).toBeNull();
  });

  it('derives scheduled, in_transit, delivered, and cancelled statuses', () => {
    const base: TradeRoute = {
      id: 'tr_1',
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 12,
      arrivalTurn: 22,
      cargo: { metal: 5000, mineral: 0, food: 0, energy: 0 },
      cancelled: false,
    };

    expect(getTradeRouteStatus(base, 9)).toBe('scheduled');
    expect(getTradeRouteStatus(base, 10)).toBe('in_transit');
    expect(getTradeRouteStatus(base, 21)).toBe('in_transit');
    expect(getTradeRouteStatus(base, 22)).toBe('delivered');
    expect(getTradeRouteStatus({ ...base, cancelled: true }, 15)).toBe('cancelled');
  });

  it('validates cargo against empty, negative, per-resource, and shared-pool limits', () => {
    const cap = { metal: 120000, mineral: 80000, shared_pool: 40000 };

    expect(validateCargo({ metal: 0, mineral: 0, food: 0, energy: 0 }, cap).valid).toBe(false);
    expect(validateCargo({ metal: -1, mineral: 100, food: 0, energy: 0 }, cap).valid).toBe(false);
    expect(validateCargo({ metal: 120001, mineral: 0, food: 0, energy: 0 }, cap).valid).toBe(false);
    expect(validateCargo({ metal: 0, mineral: 80001, food: 0, energy: 0 }, cap).valid).toBe(false);
    expect(validateCargo({ metal: 0, mineral: 0, food: 25000, energy: 15001 }, cap).valid).toBe(false);
    expect(validateCargo({ metal: 120000, mineral: 80000, food: 25000, energy: 15000 }, cap)).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('reuses the latest active one-way travel ticks between a planet pair in either direction', () => {
    const routes: TradeRoute[] = [
      {
        id: 'tr_1',
        shipId: 'freighter',
        sourcePlanetId: 'planet-1',
        destinationPlanetId: 'planet-2',
        departureTurn: 5,
        travelTicks: 14,
        arrivalTurn: 19,
        cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
        cancelled: false,
      },
      {
        id: 'tr_2',
        shipId: 'freighter',
        sourcePlanetId: 'planet-1',
        destinationPlanetId: 'planet-2',
        departureTurn: 10,
        travelTicks: 9,
        arrivalTurn: 19,
        cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
        cancelled: true,
      },
    ];

    expect(getDefaultTravelTicksForPair(routes, 'planet-1', 'planet-2')).toBe(14);
    expect(getDefaultTravelTicksForPair(routes, 'planet-2', 'planet-1')).toBe(14);
    expect(getDefaultTravelTicksForPair(routes, 'planet-1', 'planet-3', 16)).toBe(16);
  });
});
