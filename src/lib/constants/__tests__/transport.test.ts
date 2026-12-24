import { describe, it, expect } from 'vitest';
import {
  TRANSPORT_SHIP_CAPACITIES,
  getTransportCapacity,
  isTransportShipId,
  normalizeTransportCargo,
  getTotalTransportCargo,
} from '../transport';

describe('transport ship constants', () => {
  it('matches official per-ship independent capacities for freighter, merchant, and trader', () => {
    expect(TRANSPORT_SHIP_CAPACITIES.freighter).toEqual({
      metal: 120_000,
      mineral: 80_000,
      food: 40_000,
      energy: 40_000,
      workers: 40_000,
      soldiers: 40_000,
      scientists: 40_000,
    });
    expect(TRANSPORT_SHIP_CAPACITIES.merchant).toEqual({
      metal: 240_000,
      mineral: 160_000,
      food: 80_000,
      energy: 80_000,
      workers: 80_000,
      soldiers: 80_000,
      scientists: 80_000,
    });
    expect(TRANSPORT_SHIP_CAPACITIES.trader).toEqual({
      metal: 480_000,
      mineral: 320_000,
      food: 160_000,
      energy: 160_000,
      workers: 160_000,
      soldiers: 160_000,
      scientists: 160_000,
    });
    expect(TRANSPORT_SHIP_CAPACITIES.command_carrier).toEqual({
      metal: 960_000,
      mineral: 640_000,
      food: 320_000,
      energy: 320_000,
      workers: 320_000,
      soldiers: 320_000,
      scientists: 320_000,
    });
  });

  it('scales capacities linearly by ship count', () => {
    expect(getTransportCapacity('freighter', 3)).toEqual({
      metal: 360_000,
      mineral: 240_000,
      food: 120_000,
      energy: 120_000,
      workers: 120_000,
      soldiers: 120_000,
      scientists: 120_000,
    });
    expect(getTransportCapacity('merchant', 0).metal).toBe(0);
  });

  it('identifies transport ships and normalizes cargo cleanly', () => {
    expect(isTransportShipId('freighter')).toBe(true);
    expect(isTransportShipId('merchant')).toBe(true);
    expect(isTransportShipId('trader')).toBe(true);
    expect(isTransportShipId('command_carrier')).toBe(true);
    expect(isTransportShipId('outpost_ship')).toBe(false);

    const cargo = normalizeTransportCargo({ metal: 500.9, workers: -20, food: 100 });
    expect(cargo).toEqual({
      metal: 500,
      mineral: 0,
      food: 100,
      energy: 0,
      workers: 0,
      soldiers: 0,
      scientists: 0,
    });
    expect(getTotalTransportCargo(cargo)).toBe(600);
  });
});
