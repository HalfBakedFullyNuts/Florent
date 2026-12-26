/**
 * Compact binary snapshot codec for BuildPlan v5 (`p5.<base64url>`).
 * Encodes only the current declarative plan — zero dead command history.
 */

import { ITEM_CODE_TABLE, ITEM_ID_TO_CODE } from './itemCodes';
import {
  PLAN_LANE_IDS,
  type BuildPlan,
  type PlanetPlan,
  type PlanFlight,
  type PlanLaneEntry,
  type PlanResearchEntry,
  type PlanShareMetadata,
} from './types';
import type { PlanetConfig, PlanetExpansionConfig } from '../game/gameState';
import {
  DEFAULT_ADDED_PLANET_STARTING,
  normalizePlanetStarting,
} from '../constants/planet';
import {
  DEFAULT_EXPANSION_TRAVEL_CHOICE,
  DEFAULT_TRAVEL_TICKS,
  type ExpansionTravelChoice,
} from '../constants/travel';
import {
  TRANSPORT_CARGO_KEYS,
  TRANSPORT_SHIP_IDS,
  createEmptyTransportCargo,
  normalizeTransportCargo,
  type TransportShipId,
} from '../constants/transport';

export const PLAN_SNAPSHOT_PREFIX = 'p5.';
const PLAN_SCHEMA_VERSION = 5;
const MAX_PLANETS = 100;
const MAX_ENTRIES_PER_LANE = 1000;
const MAX_FLIGHTS = 500;

const EXPANSION_TRAVEL_TO_CODE: Record<ExpansionTravelChoice, number> = {
  inside_system: 0,
  inside_galaxy: 1,
  galaxy_to_galaxy: 2,
};
const EXPANSION_TRAVEL_FROM_CODE: readonly ExpansionTravelChoice[] = [
  'inside_system',
  'inside_galaxy',
  'galaxy_to_galaxy',
];
const TRANSPORT_SHIP_TO_CODE: Record<TransportShipId, number> = Object.fromEntries(
  TRANSPORT_SHIP_IDS.map((id, idx) => [id, idx]),
) as Record<TransportShipId, number>;

const TAG_ITEM = 0;
const TAG_ITEM_SHORTFALL = 1;
const TAG_WAIT = 2;
const TAG_DEMOLISH = 3;
const TAG_ITEM_BY_NAME = 4;
const TAG_ITEM_BY_NAME_SHORTFALL = 5;
const TAG_DEMOLISH_BY_NAME = 6;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

class ByteWriter {
  private bytes: number[] = [];

  writeByte(v: number): void {
    this.bytes.push(v & 0xff);
  }

  writeVarint(v: number): void {
    let n = Math.max(0, Math.floor(v));
    while (n >= 0x80) {
      this.bytes.push((n & 0x7f) | 0x80);
      n = Math.floor(n / 128);
    }
    this.bytes.push(n & 0x7f);
  }

  writeString(str: string): void {
    const encoded = textEncoder.encode(str);
    this.writeVarint(encoded.length);
    for (let i = 0; i < encoded.length; i++) this.bytes.push(encoded[i]);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

class ByteReader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}

  done(): boolean {
    return this.offset >= this.data.length;
  }

  readByte(): number {
    if (this.offset >= this.data.length) throw new Error('Unexpected end of p5 payload');
    return this.data[this.offset++];
  }

  readVarint(): number {
    let result = 0;
    let multiplier = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.readByte();
      result += (b & 0x7f) * multiplier;
      if ((b & 0x80) === 0) return result;
      multiplier *= 128;
    }
    throw new Error('Varint overflow in p5 payload');
  }

  readString(): string {
    const len = this.readVarint();
    if (this.offset + len > this.data.length) throw new Error('String truncated in p5 payload');
    const slice = this.data.subarray(this.offset, this.offset + len);
    this.offset += len;
    return textDecoder.decode(slice);
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function writePlanetConfig(w: ByteWriter, cfg: PlanetConfig): void {
  w.writeString(cfg.name);
  w.writeVarint(cfg.startTurn);

  const a = [
    Math.round((cfg.abundance.metal ?? 1) * 100),
    Math.round((cfg.abundance.mineral ?? 1) * 100),
    Math.round((cfg.abundance.food ?? 1) * 100),
    Math.round((cfg.abundance.energy ?? 1) * 100),
    Math.round((cfg.abundance.research_points ?? 1) * 100),
  ];
  const hasCustomAbundance = a.some((v) => v !== 100);
  const hasCustomSpace = cfg.space.groundCap !== 60 || cfg.space.orbitalCap !== 40;
  const starting = normalizePlanetStarting(cfg.starting);
  const hasCustomStarting =
    starting.workersTotal !== DEFAULT_ADDED_PLANET_STARTING.workersTotal ||
    starting.structures.metal_mine !== DEFAULT_ADDED_PLANET_STARTING.structures.metal_mine ||
    starting.structures.mineral_extractor !== DEFAULT_ADDED_PLANET_STARTING.structures.mineral_extractor ||
    starting.structures.farm !== DEFAULT_ADDED_PLANET_STARTING.structures.farm ||
    starting.structures.solar_generator !== DEFAULT_ADDED_PLANET_STARTING.structures.solar_generator;
  const exp = cfg.expansion;
  const hasExpansion = exp !== undefined;

  const flags =
    (hasCustomAbundance ? 1 : 0) |
    (hasCustomSpace ? 2 : 0) |
    (hasCustomStarting ? 4 : 0) |
    (hasExpansion ? 8 : 0);
  w.writeByte(flags);

  if (hasCustomAbundance) a.forEach((v) => w.writeVarint(v));
  if (hasCustomSpace) {
    w.writeVarint(cfg.space.groundCap);
    w.writeVarint(cfg.space.orbitalCap);
  }
  if (hasCustomStarting) {
    w.writeVarint(starting.workersTotal);
    w.writeVarint(starting.structures.metal_mine);
    w.writeVarint(starting.structures.mineral_extractor);
    w.writeVarint(starting.structures.farm);
    w.writeVarint(starting.structures.solar_generator);
  }
  if (exp) {
    const expFlags =
      (exp.method === 'invasion' ? 1 : 0) |
      (exp.travelTicks !== undefined ? 2 : 0) |
      (exp.sourcePlanetIndex !== undefined ? 4 : 0) |
      (exp.departureTurn !== undefined ? 8 : 0) |
      (exp.soldierCost !== undefined && exp.soldierCost > 0 ? 16 : 0) |
      (exp.travelChoice !== undefined ? 32 : 0);
    w.writeByte(expFlags);
    if (exp.travelChoice !== undefined) {
      w.writeByte(EXPANSION_TRAVEL_TO_CODE[exp.travelChoice] ?? 0);
    }
    if (exp.travelTicks !== undefined) w.writeVarint(exp.travelTicks);
    if (exp.sourcePlanetIndex !== undefined) w.writeVarint(exp.sourcePlanetIndex);
    if (exp.departureTurn !== undefined) w.writeVarint(exp.departureTurn);
    if (exp.soldierCost !== undefined && exp.soldierCost > 0) w.writeVarint(exp.soldierCost);
  }
}

function readPlanetConfig(r: ByteReader): PlanetConfig {
  const name = r.readString();
  const startTurn = r.readVarint();
  const flags = r.readByte();

  const abundance =
    (flags & 1) !== 0
      ? {
          metal: r.readVarint() / 100,
          mineral: r.readVarint() / 100,
          food: r.readVarint() / 100,
          energy: r.readVarint() / 100,
          research_points: r.readVarint() / 100,
        }
      : { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 };

  const space =
    (flags & 2) !== 0
      ? { groundCap: r.readVarint(), orbitalCap: r.readVarint() }
      : { groundCap: 60, orbitalCap: 40 };

  const starting =
    (flags & 4) !== 0
      ? {
          workersTotal: r.readVarint(),
          structures: {
            metal_mine: r.readVarint(),
            mineral_extractor: r.readVarint(),
            farm: r.readVarint(),
            solar_generator: r.readVarint(),
          },
        }
      : normalizePlanetStarting(undefined);

  let expansion: PlanetExpansionConfig | undefined;
  if ((flags & 8) !== 0) {
    const expFlags = r.readByte();
    const method = (expFlags & 1) !== 0 ? 'invasion' : 'outpost';
    expansion = { method };
    if ((expFlags & 32) !== 0) {
      const travelCode = r.readByte();
      expansion.travelChoice = EXPANSION_TRAVEL_FROM_CODE[travelCode] ?? DEFAULT_EXPANSION_TRAVEL_CHOICE;
    }
    if ((expFlags & 2) !== 0) expansion.travelTicks = r.readVarint();
    if ((expFlags & 4) !== 0) expansion.sourcePlanetIndex = r.readVarint();
    if ((expFlags & 8) !== 0) expansion.departureTurn = r.readVarint();
    if ((expFlags & 16) !== 0) expansion.soldierCost = r.readVarint();
    if (expansion.travelTicks === undefined && expansion.departureTurn !== undefined) {
      expansion.travelTicks = DEFAULT_TRAVEL_TICKS;
    }
  }

  return { name, startTurn, abundance, space, starting, expansion };
}

function writeLaneEntries(w: ByteWriter, entries: PlanLaneEntry[]): void {
  w.writeVarint(entries.length);
  for (const e of entries) {
    if (e.kind === 'wait') {
      w.writeByte(TAG_WAIT);
      w.writeVarint(e.turns);
      continue;
    }
    if (e.kind === 'demolish') {
      const code = ITEM_ID_TO_CODE[e.targetId];
      if (code !== undefined) {
        w.writeByte(TAG_DEMOLISH);
        w.writeVarint(code);
      } else {
        w.writeByte(TAG_DEMOLISH_BY_NAME);
        w.writeString(e.targetId);
      }
      continue;
    }
    const code = ITEM_ID_TO_CODE[e.itemId];
    if (code !== undefined) {
      w.writeByte(e.allowShortfall ? TAG_ITEM_SHORTFALL : TAG_ITEM);
      w.writeVarint(code);
    } else {
      w.writeByte(e.allowShortfall ? TAG_ITEM_BY_NAME_SHORTFALL : TAG_ITEM_BY_NAME);
      w.writeString(e.itemId);
    }
    w.writeVarint(e.quantity);
  }
}

function readLaneEntries(r: ByteReader): PlanLaneEntry[] {
  const count = r.readVarint();
  if (count > MAX_ENTRIES_PER_LANE) throw new Error(`Too many lane entries: ${count}`);
  const out: PlanLaneEntry[] = [];
  for (let i = 0; i < count; i++) {
    const tag = r.readByte();
    if (tag === TAG_WAIT) {
      out.push({ kind: 'wait', turns: r.readVarint() });
    } else if (tag === TAG_DEMOLISH) {
      const id = ITEM_CODE_TABLE[r.readVarint()];
      if (!id) throw new Error('Unknown demolish item code in p5 payload');
      out.push({ kind: 'demolish', targetId: id });
    } else if (tag === TAG_DEMOLISH_BY_NAME) {
      out.push({ kind: 'demolish', targetId: r.readString() });
    } else if (tag === TAG_ITEM || tag === TAG_ITEM_SHORTFALL) {
      const id = ITEM_CODE_TABLE[r.readVarint()];
      if (!id) throw new Error('Unknown item code in p5 payload');
      const quantity = r.readVarint();
      out.push(
        tag === TAG_ITEM_SHORTFALL
          ? { kind: 'item', itemId: id, quantity, allowShortfall: true }
          : { kind: 'item', itemId: id, quantity },
      );
    } else if (tag === TAG_ITEM_BY_NAME || tag === TAG_ITEM_BY_NAME_SHORTFALL) {
      const id = r.readString();
      const quantity = r.readVarint();
      out.push(
        tag === TAG_ITEM_BY_NAME_SHORTFALL
          ? { kind: 'item', itemId: id, quantity, allowShortfall: true }
          : { kind: 'item', itemId: id, quantity },
      );
    } else {
      throw new Error(`Unknown lane entry tag: ${tag}`);
    }
  }
  return out;
}

function writeResearchEntries(w: ByteWriter, entries: PlanResearchEntry[]): void {
  w.writeVarint(entries.length);
  for (const e of entries) {
    if (e.kind === 'wait') {
      w.writeByte(TAG_WAIT);
      w.writeVarint(e.turns);
      continue;
    }
    const code = ITEM_ID_TO_CODE[e.itemId];
    if (code !== undefined) {
      w.writeByte(TAG_ITEM);
      w.writeVarint(code);
    } else {
      w.writeByte(TAG_ITEM_BY_NAME);
      w.writeString(e.itemId);
    }
  }
}

function readResearchEntries(r: ByteReader): PlanResearchEntry[] {
  const count = r.readVarint();
  if (count > MAX_ENTRIES_PER_LANE) throw new Error(`Too many research entries: ${count}`);
  const out: PlanResearchEntry[] = [];
  for (let i = 0; i < count; i++) {
    const tag = r.readByte();
    if (tag === TAG_WAIT) {
      out.push({ kind: 'wait', turns: r.readVarint() });
    } else if (tag === TAG_ITEM) {
      const id = ITEM_CODE_TABLE[r.readVarint()];
      if (!id) throw new Error('Unknown research code in p5 payload');
      out.push({ kind: 'research', itemId: id });
    } else if (tag === TAG_ITEM_BY_NAME) {
      out.push({ kind: 'research', itemId: r.readString() });
    } else {
      throw new Error(`Unknown research entry tag: ${tag}`);
    }
  }
  return out;
}

function writeFlight(w: ByteWriter, f: PlanFlight): void {
  w.writeVarint(f.sourcePlanetIndex);
  w.writeVarint(f.destPlanetIndex);
  w.writeByte(TRANSPORT_SHIP_TO_CODE[f.shipId] ?? 0);
  w.writeVarint(f.shipCount);
  w.writeVarint(f.departureTurn);
  w.writeVarint(f.travelTicks);
  const cargo = normalizeTransportCargo(f.cargo);
  let mask = 0;
  TRANSPORT_CARGO_KEYS.forEach((key, idx) => {
    if (cargo[key] > 0) mask |= 1 << idx;
  });
  w.writeByte(mask);
  TRANSPORT_CARGO_KEYS.forEach((key, idx) => {
    if ((mask & (1 << idx)) !== 0) w.writeVarint(cargo[key]);
  });
}

function readFlight(r: ByteReader, idx: number): PlanFlight {
  const sourcePlanetIndex = r.readVarint();
  const destPlanetIndex = r.readVarint();
  const shipCode = r.readByte();
  const shipId = TRANSPORT_SHIP_IDS[shipCode];
  if (!shipId) throw new Error(`Unknown transport ship code: ${shipCode}`);
  const shipCount = r.readVarint();
  const departureTurn = r.readVarint();
  const travelTicks = r.readVarint();
  const mask = r.readByte();
  const cargo = createEmptyTransportCargo();
  TRANSPORT_CARGO_KEYS.forEach((key, bit) => {
    if ((mask & (1 << bit)) !== 0) cargo[key] = r.readVarint();
  });
  return {
    id: `tr_${idx + 1}`,
    sourcePlanetIndex,
    destPlanetIndex,
    shipId,
    shipCount,
    departureTurn,
    travelTicks,
    cargo,
  };
}

export function encodeBuildPlan(plan: BuildPlan): string {
  const w = new ByteWriter();
  w.writeByte(PLAN_SCHEMA_VERSION);
  w.writeVarint(plan.planets.length);
  for (const planet of plan.planets) {
    writePlanetConfig(w, planet.config);
    for (const laneId of PLAN_LANE_IDS) {
      writeLaneEntries(w, planet.lanes[laneId]);
    }
  }
  writeResearchEntries(w, plan.research);
  w.writeVarint(plan.flights.length);
  for (const flight of plan.flights) {
    writeFlight(w, flight);
  }
  if (plan.share) {
    w.writeByte(1);
    w.writeString(plan.share.name);
    w.writeString(plan.share.author);
    w.writeString(plan.share.sharedAt);
  } else {
    w.writeByte(0);
  }
  return `${PLAN_SNAPSHOT_PREFIX}${bytesToBase64Url(w.toUint8Array())}`;
}

export function decodeBuildPlan(encoded: string): BuildPlan | null {
  if (!encoded.startsWith(PLAN_SNAPSHOT_PREFIX)) return null;
  try {
    const r = new ByteReader(base64UrlToBytes(encoded.slice(PLAN_SNAPSHOT_PREFIX.length)));
    const version = r.readByte();
    if (version !== PLAN_SCHEMA_VERSION) return null;

    const planetCount = r.readVarint();
    if (planetCount < 1 || planetCount > MAX_PLANETS) throw new Error(`Invalid planet count: ${planetCount}`);

    const planets: PlanetPlan[] = [];
    for (let i = 0; i < planetCount; i++) {
      const config = readPlanetConfig(r);
      const building = readLaneEntries(r);
      const ship = readLaneEntries(r);
      const colonist = readLaneEntries(r);
      planets.push({
        id: `planet-${i + 1}`,
        config,
        lanes: { building, ship, colonist },
      });
    }

    const research = readResearchEntries(r);
    const flightCount = r.readVarint();
    if (flightCount > MAX_FLIGHTS) throw new Error(`Too many flights: ${flightCount}`);
    const flights = Array.from({ length: flightCount }, (_, i) => readFlight(r, i));

    let share: PlanShareMetadata | null = null;
    const hasShare = r.readByte();
    if (hasShare === 1) {
      share = {
        name: r.readString(),
        author: r.readString(),
        sharedAt: r.readString(),
      };
    } else if (hasShare !== 0) {
      throw new Error(`Invalid share marker: ${hasShare}`);
    }

    if (!r.done()) throw new Error('Trailing bytes in p5 payload');

    const plan: BuildPlan = {
      schemaVersion: 5,
      planets,
      research,
      flights,
    };
    if (share) plan.share = share;
    return plan;
  } catch (error) {
    console.warn('[BuildPlan] Failed to decode p5 payload:', error);
    return null;
  }
}
