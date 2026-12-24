/**
 * Transport ship cargo capacities and helper utilities.
 * Each capacity applies independently per cargo type on a single ship ("each, every kind at once").
 */

export const TRANSPORT_SHIP_IDS = ['freighter', 'merchant', 'trader', 'command_carrier'] as const;

export type TransportShipId = (typeof TRANSPORT_SHIP_IDS)[number];

export const TRANSPORT_CARGO_KEYS = [
  'metal',
  'mineral',
  'food',
  'energy',
  'workers',
  'soldiers',
  'scientists',
] as const;

export type TransportCargoKey = (typeof TRANSPORT_CARGO_KEYS)[number];

export type TransportCargo = Record<TransportCargoKey, number>;

export const TRANSPORT_SHIP_CAPACITIES: Record<TransportShipId, TransportCargo> = {
  freighter: {
    metal: 120_000,
    mineral: 80_000,
    food: 40_000,
    energy: 40_000,
    workers: 40_000,
    soldiers: 40_000,
    scientists: 40_000,
  },
  merchant: {
    metal: 240_000,
    mineral: 160_000,
    food: 80_000,
    energy: 80_000,
    workers: 80_000,
    soldiers: 80_000,
    scientists: 80_000,
  },
  trader: {
    metal: 480_000,
    mineral: 320_000,
    food: 160_000,
    energy: 160_000,
    workers: 160_000,
    soldiers: 160_000,
    scientists: 160_000,
  },
  command_carrier: {
    metal: 960_000,
    mineral: 640_000,
    food: 320_000,
    energy: 320_000,
    workers: 320_000,
    soldiers: 320_000,
    scientists: 320_000,
  },
};

export function isTransportShipId(shipId: string): shipId is TransportShipId {
  return (TRANSPORT_SHIP_IDS as readonly string[]).includes(shipId);
}

export function createEmptyTransportCargo(): TransportCargo {
  return {
    metal: 0,
    mineral: 0,
    food: 0,
    energy: 0,
    workers: 0,
    soldiers: 0,
    scientists: 0,
  };
}

export function getTransportCapacity(
  shipId: TransportShipId,
  shipCount: number
): TransportCargo {
  const count = Math.max(0, Math.floor(shipCount));
  const perShip = TRANSPORT_SHIP_CAPACITIES[shipId];
  return {
    metal: perShip.metal * count,
    mineral: perShip.mineral * count,
    food: perShip.food * count,
    energy: perShip.energy * count,
    workers: perShip.workers * count,
    soldiers: perShip.soldiers * count,
    scientists: perShip.scientists * count,
  };
}

export function normalizeTransportCargo(
  cargo?: Partial<TransportCargo>
): TransportCargo {
  const result = createEmptyTransportCargo();
  if (!cargo) return result;
  for (const key of TRANSPORT_CARGO_KEYS) {
    const raw = cargo[key];
    result[key] =
      typeof raw === 'number' && Number.isFinite(raw)
        ? Math.max(0, Math.floor(raw))
        : 0;
  }
  return result;
}

export function getTotalTransportCargo(cargo: TransportCargo): number {
  let total = 0;
  for (const key of TRANSPORT_CARGO_KEYS) {
    total += cargo[key];
  }
  return total;
}
