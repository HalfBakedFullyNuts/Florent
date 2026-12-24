/**
 * URL State Encoding v3 - Binary-packed command history
 *
 * v3 changes vs v2:
 *   - New links are encoded as `b3.<base64url bytes>` instead of compressed JSON
 *   - Planet configs, commands, and share metadata are packed as varints/UTF-8
 *   - v1/v2 compressed JSON links remain readable
 *
 * URL State Encoding v2 - Compact Command History
 *
 * v2 changes vs v1:
 *   - Item IDs replaced by numeric codes (0-49, append-only table)
 *   - Work item IDs replaced by sequential integers (seqId) — fixes cancel-on-reload bug
 *   - Turn dropped from queue commands (always 1)
 *   - Planet defaults (abundance 1.0, space 60/40) omitted from URL
 *   - Lane names abbreviated to single char: b/s/n/r
 *   - 'reset' renamed to 'x'
 *
 * Backward compat: v1 URLs are still decoded correctly.
 */

import LZString from 'lz-string';
import {
  GameState,
  PlanetConfig,
  type PlanetTransfer,
  type PlanetTransferInput,
  addPlanet,
  addTransfer,
  getLocalResearchGateForItem,
  refreshLocalResearchGates,
  removePlanet,
  removeTransfer,
  resetToHomeworld,
  syncLocalResearchGatesIfStale,
  updatePlanetConfig,
} from './gameState';
import { GameController } from './commands';
import { getDefs } from '../sim/engine/defsRegistry';
import { cancelGlobalResearch, getGlobalResearchPlanView, getResearchCompletionTurns, queueGlobalResearch, queueGlobalResearchWait, reorderGlobalResearch } from './globalResearch';
import { getLaneView } from './selectors';
import { LaneId } from '../sim/engine/types';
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
  type TransportCargo,
  type TransportShipId,
  createEmptyTransportCargo,
  normalizeTransportCargo,
} from '../constants/transport';

const STATE_VERSION_V1 = 1;
const STATE_VERSION_V2 = 2;
const STATE_VERSION_V3 = 3;
const STATE_VERSION_V4 = 4;
const BINARY_STATE_PREFIX = 'b3.';
const COMPACT_SHARE_PREFIX = 'q4.';

// ---------------------------------------------------------------------------
// v2 item code table — APPEND ONLY, never reorder existing entries
// ---------------------------------------------------------------------------
const V2_ITEM_IDS: readonly string[] = [
  'army_barracks',           // 0
  'battleship',              // 1
  'bomber',                  // 2
  'colony',                  // 3
  'command_carrier',         // 4
  'comms_satellite',         // 5
  'core_metal_mine',         // 6
  'core_mineral_extractor',  // 7
  'cruiser',                 // 8
  'destroyer',               // 9
  'energy_booster',          // 10
  'farm',                    // 11
  'fighter',                 // 12
  'food_purifier',           // 13
  'freighter',               // 14
  'frigate',                 // 15
  'habitat',                 // 16
  'heavy_weapons_factory',   // 17
  'hospital',                // 18
  'hydroponics_dome',        // 19
  'hydroponics_lab',         // 20
  'hyperspace_beacon',       // 21
  'invasion_ship',           // 22
  'jump_gate',               // 23
  'land_reclamation',        // 24
  'launch_site',             // 25
  'leisure_centre',          // 26
  'light_weapons_factory',   // 27
  'living_quarters',         // 28
  'merchant',                // 29
  'metal_mine',              // 30
  'metal_refinery',          // 31
  'metropolis',              // 32
  'mineral_extractor',       // 33
  'mineral_processor',       // 34
  'orbital_clearing',        // 35
  'outpost',                 // 36
  'outpost_ship',            // 37
  'research_lab',            // 38
  'scientist',               // 39
  'shipyard',                // 40
  'solar_array',             // 41
  'solar_generator',         // 42
  'solar_station',           // 43
  'soldier',                 // 44
  'space_dock',              // 45
  'strip_metal_mine',        // 46
  'strip_mineral_extractor', // 47
  'trader',                  // 48
  'worker',                  // 49
  'planet_management',       // 50
  'resource_collection',     // 51
  'fleet_technology',        // 52
  'pl_6',                    // 53
  'pl_8',                    // 54
  'pl_10',                   // 55
  'pl_12',                   // 56
  'pl_14',                   // 57
  'pl_16',                   // 58
  'pl_18',                   // 59
  'pl_20',                   // 60
  'pl_22',                   // 61
  'pl_24',                   // 62
  'merchant_research',       // 63
  'trader_research',         // 64
  'war_ship_design',         // 65
  'warp_theory',             // 66
  'destroyer_research',      // 67
  'cruiser_research',        // 68
  'battleship_research',     // 69
  'hyperspace_beacon_research', // 70
  'jump_gate_research',      // 71
  'core_metal_mine_research', // 72
  'core_mineral_extractor_research', // 73
  'hydroponics_lab_research', // 74
  'solar_array_research',    // 75
  'mass_production',         // 76
  'land_enhancement',        // 77
  'metal_refinery_research', // 78
  'mineral_processor_research', // 79
  'food_purifier_research',  // 80
  'energy_booster_research', // 81
  'strip_metal_mine_research', // 82
  'strip_mineral_extractor_research', // 83
  'hydroponics_dome_research', // 84
  'solar_station_research',  // 85
  'spy_centre',              // 86
  'scout',                   // 87
  'colonization_ship',       // 88
  'fast_expansion',          // 89
  'ql_5',                    // 90
  'ql_6',                    // 91
  'ql_7',                    // 92
  'ql_8',                    // 93
  'ql_9',                    // 94
  'ql_10',                   // 95
  'pl_26',                   // 96
  'pl_28',                   // 97
  'pl_30',                   // 98
  'pl_32',                   // 99
  'pl_34',                   // 100
  'pl_36',                   // 101
  'pl_38',                   // 102
  'pl_40',                   // 103
  'pl_42',                   // 104
  'pl_44',                   // 105
  'pl_46',                   // 106
  'pl_48',                   // 107
  'pl_50',                   // 108
  'pl_52',                   // 109
  'pl_54',                   // 110
  'pl_56',                   // 111
  'pl_58',                   // 112
  'pl_60',                   // 113
  'pl_62',                   // 114
  'pl_64',                   // 115
  'pl_66',                   // 116
  'pl_68',                   // 117
  'pl_70',                   // 118
  'pl_72',                   // 119
  'pl_74',                   // 120
  'pl_76',                   // 121
  'pl_78',                   // 122
  'pl_80',                   // 123
  'pl_82',                   // 124
  'pl_84',                   // 125
  'pl_86',                   // 126
  'pl_88',                   // 127
  'pl_90',                   // 128
  'pl_92',                   // 129
  'pl_94',                   // 130
  'pl_96',                   // 131
  'pl_98',                   // 132
  'pl_100',                  // 133
  'spy_limit_2',             // 134
  'spy_limit_3',             // 135
  'spy_limit_4',             // 136
  'spy_limit_5',             // 137
  'spy_limit_6',             // 138
  'spy_limit_7',             // 139
  'spy_limit_8',             // 140
  'spy_limit_9',             // 141
  'spy_limit_10',            // 142
  'spy_limit_11',            // 143
  'spy_limit_12',            // 144
  'reconnaissance_tactics',  // 145
  'strategic_intelligence',  // 146
  'resource_larceny',        // 147
  'industrial_espionage',    // 148
  'ship_sabotage',           // 149
  'building_sabotage',       // 150
  'counter_espionage_hunting', // 151
  'orbital_ring',            // 152
  'super_capital_ship_research', // 153
];

const V2_ITEM_CODE: Record<string, number> = Object.fromEntries(
  V2_ITEM_IDS.map((id, i) => [id, i])
);

const V2_LANE_ENC: Record<string, string> = {
  building: 'b', ship: 's', colonist: 'n', research: 'r',
};
const V2_LANE_DEC: Record<string, LaneId> = {
  b: 'building', s: 'ship', n: 'colonist', r: 'research',
};

// Default planet values — omitted from v2 URL to save space
const DEFAULT_ABUNDANCE = [1, 1, 1, 1, 1];
const DEFAULT_SPACE: [number, number] = [60, 40];
const DEFAULT_STARTING_POP = DEFAULT_ADDED_PLANET_STARTING.workersTotal;
const DEFAULT_STARTING_STRUCTURES: [number, number, number, number] = [
  DEFAULT_ADDED_PLANET_STARTING.structures.metal_mine,
  DEFAULT_ADDED_PLANET_STARTING.structures.mineral_extractor,
  DEFAULT_ADDED_PLANET_STARTING.structures.farm,
  DEFAULT_ADDED_PLANET_STARTING.structures.solar_generator,
];
const EXPANSION_TRAVEL_TO_CODE: Record<ExpansionTravelChoice, number> = {
  inside_system: 0,
  inside_galaxy: 1,
  galaxy_to_galaxy: 2,
};
const EXPANSION_TRAVEL_FROM_CODE: Record<number, ExpansionTravelChoice> = {
  0: 'inside_system',
  1: 'inside_galaxy',
  2: 'galaxy_to_galaxy',
};
const EXPANSION_CODE_INVASION = 3;
const EXPANSION_CUSTOM_OUTPOST_OFFSET = 3;
const TRANSPORT_SHIP_TO_CODE: Record<TransportShipId, number> = {
  freighter: 0,
  merchant: 1,
  trader: 2,
  command_carrier: 3,
};
const TRANSPORT_SHIP_FROM_CODE: Record<number, TransportShipId> = {
  0: 'freighter',
  1: 'merchant',
  2: 'trader',
  3: 'command_carrier',
};

// ---------------------------------------------------------------------------
// Command types
// ---------------------------------------------------------------------------

// v1 format (kept for backward-compat decode only)
type V1CommandType =
  | ['q', number, number, string, number]
  | ['c', number, LaneId, string]
  | ['r', number, LaneId, string, number]
  | ['a', number, number]
  | ['p', V1CompactPlanetConfig]
  | ['s', number]
  | ['qr', string]
  | ['qw', number]
  | ['reset', number];

// v2 format
type V2CommandType =
  | ['q', number, number, number]           // queue: planetIdx, itemCode, qty
  | ['w', number, string, number]           // wait: planetIdx, laneCode, turns
  | ['c', number, string, number]           // cancel: planetIdx, laneCode, seqId
  | ['r', number, string, number, number]   // reorder: planetIdx, laneCode, seqId, newIdx
  | ['p', V2CompactPlanetConfig]            // add planet
  | ['ep', number, V2CompactPlanetConfig]   // edit planet: planetIdx, config
  | ['s', number]                           // switch planet
  | ['qr', number]                          // queue research: itemCode
  | ['qw', number]                          // queue research wait: turns
  | ['xa']                                  // reset all additional planets and home queue
  | ['sf', number, string, number]          // accept shortfall: planetIdx, laneCode, seqId
  | ['x', number]                           // reset: planetIdx
  | ['dp', number]                          // delete planet: planetIdx
  | ['tr', number, number, number, number, number, number, number, number, number, number, number, number, number]
  | ['ct', number];                         // cancel transfer: transferSeqId

// Union used at runtime
type CommandType = V1CommandType | V2CommandType;

interface V1CompactPlanetConfig {
  n: string; t: number; a: number[]; s: [number, number];
}
interface V2CompactPlanetConfig {
  n: string;
  st?: number;
  a?: number[];
  s?: [number, number];
  p?: number;
  b?: [number, number, number, number];
  tc?: number;
  tt?: number;
  sc?: number;
  o?: number;
  d?: number;
}

interface GameSnapshot {
  v: number;
  planets: (V1CompactPlanetConfig | V2CompactPlanetConfig)[];
  cmds: CommandType[];
  share?: V2ShareMetadata;
}

const STATE_HASH_PREFIX = 'state=';
const COMPACT_SHARE_HASH_PREFIX = 'q=';

interface V2ShareMetadata {
  n?: string;
  a?: string;
  t?: string;
}

export interface ShareMetadata {
  name: string;
  author: string;
  sharedAt: string;
}

// ---------------------------------------------------------------------------
// Planet config helpers
// ---------------------------------------------------------------------------

function compactPlanetConfigV2(config: PlanetConfig): V2CompactPlanetConfig {
  const compact: V2CompactPlanetConfig = { n: config.name };
  if (config.startTurn !== 1) compact.st = config.startTurn;
  const a = [
    config.abundance.metal, config.abundance.mineral,
    config.abundance.food, config.abundance.energy,
    config.abundance.research_points,
  ];
  if (a.some((v, i) => v !== DEFAULT_ABUNDANCE[i])) compact.a = a;
  const s: [number, number] = [config.space.groundCap, config.space.orbitalCap];
  if (s[0] !== DEFAULT_SPACE[0] || s[1] !== DEFAULT_SPACE[1]) compact.s = s;
  const starting = normalizePlanetStarting(config.starting);
  if (starting.workersTotal !== DEFAULT_STARTING_POP) compact.p = starting.workersTotal;
  const b: [number, number, number, number] = [
    starting.structures.metal_mine,
    starting.structures.mineral_extractor,
    starting.structures.farm,
    starting.structures.solar_generator,
  ];
  if (b.some((v, i) => v !== DEFAULT_STARTING_STRUCTURES[i])) compact.b = b;
  if (config.expansion) {
    if (config.expansion.method === 'invasion') {
      compact.tc = EXPANSION_CODE_INVASION;
      compact.tt = Math.max(1, Math.floor(config.expansion.travelTicks ?? DEFAULT_TRAVEL_TICKS));
      compact.sc = Math.max(1, Math.floor(config.expansion.soldierCost ?? 1));
    } else if (config.expansion.travelTicks !== undefined) {
      compact.tc = Math.max(1, Math.floor(config.expansion.travelTicks)) + EXPANSION_CUSTOM_OUTPOST_OFFSET;
    } else {
      compact.tc =
        EXPANSION_TRAVEL_TO_CODE[
          config.expansion.travelChoice ?? DEFAULT_EXPANSION_TRAVEL_CHOICE
        ];
    }
    if (config.expansion.sourcePlanetIndex !== undefined) {
      compact.o = config.expansion.sourcePlanetIndex;
    }
    if (config.expansion.departureTurn !== undefined) {
      compact.d = config.expansion.departureTurn;
    }
  }
  return compact;
}

function expandPlanetExpansionV2(
  compact: V2CompactPlanetConfig
): PlanetConfig['expansion'] {
  if (compact.tc === EXPANSION_CODE_INVASION) {
    return {
      method: 'invasion',
      travelTicks: Math.max(1, Math.floor(compact.tt ?? DEFAULT_TRAVEL_TICKS)),
      soldierCost: Math.max(1, Math.floor(compact.sc ?? 1)),
      sourcePlanetIndex: compact.o,
      departureTurn: compact.d,
    };
  }
  if (compact.tc !== undefined && compact.tc > EXPANSION_CUSTOM_OUTPOST_OFFSET) {
    return {
      method: 'outpost',
      travelTicks: compact.tc - EXPANSION_CUSTOM_OUTPOST_OFFSET,
      sourcePlanetIndex: compact.o,
      departureTurn: compact.d,
    };
  }
  if (compact.tc !== undefined || compact.o !== undefined || compact.d !== undefined) {
    const travelChoice =
      compact.tc !== undefined
        ? EXPANSION_TRAVEL_FROM_CODE[compact.tc] ?? DEFAULT_EXPANSION_TRAVEL_CHOICE
        : DEFAULT_EXPANSION_TRAVEL_CHOICE;
    return {
      travelChoice,
      sourcePlanetIndex: compact.o,
      departureTurn: compact.d,
    };
  }
  return undefined;
}

function expandPlanetConfigV2(compact: V2CompactPlanetConfig): PlanetConfig {
  const a = compact.a ?? DEFAULT_ABUNDANCE;
  const s = compact.s ?? DEFAULT_SPACE;
  const b = compact.b ?? DEFAULT_STARTING_STRUCTURES;
  return {
    name: compact.n,
    startTurn: compact.st ?? 1,
    abundance: {
      metal: a[0], mineral: a[1], food: a[2],
      energy: a[3], research_points: a[4],
    },
    space: { groundCap: s[0], orbitalCap: s[1] },
    starting: {
      workersTotal: compact.p ?? DEFAULT_STARTING_POP,
      structures: {
        metal_mine: b[0],
        mineral_extractor: b[1],
        farm: b[2],
        solar_generator: b[3],
      },
    },
    expansion: expandPlanetExpansionV2(compact),
  };
}

function expandPlanetConfigV1(compact: V1CompactPlanetConfig): PlanetConfig {
  return {
    name: compact.n,
    startTurn: compact.t,
    abundance: {
      metal: compact.a[0], mineral: compact.a[1], food: compact.a[2],
      energy: compact.a[3], research_points: compact.a[4],
    },
    space: { groundCap: compact.s[0], orbitalCap: compact.s[1] },
    starting: normalizePlanetStarting(),
  };
}

// ---------------------------------------------------------------------------
// CommandHistory — records player actions for URL encoding
// ---------------------------------------------------------------------------

export interface CommandHistoryCheckpoint {
  length: number;
  nextSeqId: number;
  entryIdToSeqId: Map<string, number>;
  nextTransferSeqId: number;
  transferIdToSeqId: Map<string, number>;
}

export class CommandHistory {
  private commands: V2CommandType[] = [];
  // seqId counter — increments with every queue command
  private nextSeqId = 1;
  // maps live entryId (from queueItem result) → seqId stored in URL
  private entryIdToSeqId = new Map<string, number>();
  private nextTransferSeqId = 1;
  private transferIdToSeqId = new Map<string, number>();

  /**
   * Record a queue command. Pass the entryId returned by queueItem so cancel/reorder
   * commands can reference it via the compact seqId.
   */
  recordQueue(planetIdx: number, itemId: string, qty: number, entryId: string) {
    const itemCode = V2_ITEM_CODE[itemId];
    if (itemCode === undefined) {
      console.warn(`[CommandHistory] Unknown item: ${itemId}`);
      return;
    }
    const seqId = this.nextSeqId++;
    this.entryIdToSeqId.set(entryId, seqId);
    this.commands.push(['q', planetIdx, itemCode, qty]);
  }

  recordQueueWait(planetIdx: number, laneId: LaneId, turns: number, entryId: string) {
    const seqId = this.nextSeqId++;
    this.entryIdToSeqId.set(entryId, seqId);
    const laneCode = V2_LANE_ENC[laneId] ?? laneId;
    this.commands.push(['w', planetIdx, laneCode, turns]);
  }

  /** Record a cancel command, referenced by the item's seqId. */
  recordCancel(planetIdx: number, laneId: LaneId, entryId: string) {
    const seqId = this.entryIdToSeqId.get(entryId);
    if (seqId === undefined) {
      console.warn(`[CommandHistory] Cancel: unknown entryId ${entryId}`);
      return;
    }
    const laneCode = V2_LANE_ENC[laneId] ?? laneId;
    this.commands.push(['c', planetIdx, laneCode, seqId]);
  }

  /** Record that the player accepted starting an entry without enough stock. */
  recordAllowShortfall(planetIdx: number, laneId: LaneId, entryId: string) {
    const seqId = this.entryIdToSeqId.get(entryId);
    if (seqId === undefined) {
      console.warn(`[CommandHistory] Shortfall: unknown entryId ${entryId}`);
      return;
    }
    this.commands.push(['sf', planetIdx, V2_LANE_ENC[laneId] ?? laneId, seqId]);
  }

  /** Record a reorder command, referenced by the item's seqId. */
  recordReorder(planetIdx: number, laneId: LaneId, entryId: string, newIndex: number) {
    const seqId = this.entryIdToSeqId.get(entryId);
    if (seqId === undefined) {
      console.warn(`[CommandHistory] Reorder: unknown entryId ${entryId}`);
      return;
    }
    const laneCode = V2_LANE_ENC[laneId] ?? laneId;
    this.commands.push(['r', planetIdx, laneCode, seqId, newIndex]);
  }

  recordAddPlanet(config: PlanetConfig) {
    this.commands.push(['p', compactPlanetConfigV2(config)]);
  }

  recordEditPlanet(planetIdx: number, config: PlanetConfig) {
    this.commands.push(['ep', planetIdx, compactPlanetConfigV2(config)]);
  }

  recordDeletePlanet(planetIdx: number) {
    this.commands.push(['dp', planetIdx]);
  }

  recordSwitchPlanet(planetIdx: number) {
    this.commands.push(['s', planetIdx]);
  }

  recordQueueResearch(itemId: string, entryId: string) {
    const itemCode = V2_ITEM_CODE[itemId];
    if (itemCode === undefined) {
      console.warn(`[CommandHistory] Unknown research item: ${itemId}`);
      return;
    }
    const seqId = this.nextSeqId++;
    this.entryIdToSeqId.set(entryId, seqId);
    this.commands.push(['qr', itemCode]);
  }

  recordQueueResearchWait(turns: number, entryId: string) {
    const seqId = this.nextSeqId++;
    this.entryIdToSeqId.set(entryId, seqId);
    this.commands.push(['qw', turns]);
  }

  recordReset(planetIdx: number) {
    this.commands.push(['x', planetIdx]);
  }

  recordResetAllPlanets() {
    this.commands.push(['xa']);
  }

  recordTransfer(input: PlanetTransferInput, transferId: string) {
    const shipCode = TRANSPORT_SHIP_TO_CODE[input.shipId];
    const seqId = this.nextTransferSeqId++;
    this.transferIdToSeqId.set(transferId, seqId);
    const cargo = normalizeTransportCargo(input.cargo);
    this.commands.push([
      'tr',
      input.sourcePlanetIndex,
      input.destPlanetIndex,
      shipCode,
      input.shipCount,
      input.departureTurn,
      input.travelTicks,
      cargo.metal,
      cargo.mineral,
      cargo.food,
      cargo.energy,
      cargo.workers,
      cargo.soldiers,
      cargo.scientists,
    ]);
  }

  recordCancelTransfer(transferId: string) {
    const seqId = this.transferIdToSeqId.get(transferId);
    if (seqId === undefined) {
      console.warn(`[CommandHistory] CancelTransfer: unknown transferId ${transferId}`);
      return;
    }
    this.commands.push(['ct', seqId]);
  }

  getCommands(): V2CommandType[] {
    return [...this.commands];
  }

  /** Marks the current history so a declined change can be rolled back with restore(). */
  checkpoint(): CommandHistoryCheckpoint {
    return {
      length: this.commands.length,
      nextSeqId: this.nextSeqId,
      entryIdToSeqId: new Map(this.entryIdToSeqId),
      nextTransferSeqId: this.nextTransferSeqId,
      transferIdToSeqId: new Map(this.transferIdToSeqId),
    };
  }

  restore(checkpoint: CommandHistoryCheckpoint): void {
    this.commands = this.commands.slice(0, checkpoint.length);
    this.nextSeqId = checkpoint.nextSeqId;
    this.entryIdToSeqId = new Map(checkpoint.entryIdToSeqId);
    this.nextTransferSeqId = checkpoint.nextTransferSeqId;
    this.transferIdToSeqId = new Map(checkpoint.transferIdToSeqId);
  }

  /**
   * Load commands from a decoded snapshot (e.g. after loading from URL).
   * Rebuilds the seqId map so future cancels from this session work correctly.
   *
   * Handles both v1 and v2 'q' command shapes:
   *   v1: ['q', planetIdx, turn, itemId(string), qty]   (5 elements)
   *   v2: ['q', planetIdx, itemCode(number), qty]       (4 elements)
   * The cmd[3] type discriminates: string => v1, number => v2.
   */
  loadFromSnapshot(cmds: CommandType[]) {
    this.commands = [];
    this.nextSeqId = 1;
    this.entryIdToSeqId.clear();
    this.nextTransferSeqId = 1;
    this.transferIdToSeqId.clear();

    for (const cmd of cmds) {
      if (cmd[0] === 'q') {
        const seqId = this.nextSeqId++;
        // Items replayed from URL get deterministic IDs __s1, __s2, …
        this.entryIdToSeqId.set(`__s${seqId}`, seqId);
        let planetIdx: number;
        let itemCode: number;
        let qty: number;
        if (typeof cmd[3] === 'string') {
          // v1: cmd[3] is the string itemId, cmd[4] is qty.
          planetIdx = cmd[1] as number;
          itemCode = V2_ITEM_CODE[cmd[3] as string] ?? -1;
          qty = (cmd[4] as number) ?? 1;
        } else {
          // v2: cmd[2] is the numeric itemCode, cmd[3] is qty.
          planetIdx = cmd[1] as number;
          itemCode = cmd[2] as number;
          qty = (cmd[3] as number) ?? 1;
        }
        this.commands.push(['q', planetIdx, itemCode, qty]);
      } else if (cmd[0] === 'w' || cmd[0] === 'qr' || cmd[0] === 'qw') {
        const seqId = this.nextSeqId++;
        this.entryIdToSeqId.set(`__s${seqId}`, seqId);
        this.commands.push(cmd as V2CommandType);
      } else if (cmd[0] === 'tr') {
        const transferSeqId = this.nextTransferSeqId++;
        this.transferIdToSeqId.set(`__tr${transferSeqId}`, transferSeqId);
        this.commands.push(cmd as V2CommandType);
      } else {
        // Keep all other commands as-is (they are version-normalised during replay)
        this.commands.push(cmd as V2CommandType);
      }
    }
  }

  clear() {
    this.commands = [];
    this.nextSeqId = 1;
    this.entryIdToSeqId.clear();
    this.nextTransferSeqId = 1;
    this.transferIdToSeqId.clear();
  }
}

// ---------------------------------------------------------------------------
// Encode / Decode
// ---------------------------------------------------------------------------

export function encodeGameState(
  planets: PlanetConfig[],
  commands: V2CommandType[],
  shareMetadata?: Partial<ShareMetadata> | null
): string {
  const share = compactShareMetadata(shareMetadata);
  const snapshotV2: GameSnapshot = {
    v: STATE_VERSION_V2,
    planets: planets.map(compactPlanetConfigV2),
    cmds: commands,
  };
  if (share) snapshotV2.share = share;

  try {
    return encodeBinarySnapshot({
      ...snapshotV2,
      v: STATE_VERSION_V3,
    });
  } catch (error) {
    console.warn('[URL State] Binary encode failed, falling back to v2:', error);
    return LZString.compressToEncodedURIComponent(JSON.stringify(snapshotV2));
  }
}

export function decodeGameState(encoded: string): GameSnapshot | null {
  if (encoded.startsWith(COMPACT_SHARE_PREFIX)) {
    return decodeCompactShareSnapshot(encoded);
  }

  if (encoded.startsWith(BINARY_STATE_PREFIX)) {
    return decodeBinarySnapshot(encoded);
  }

  try {
    const json = LZString.decompressFromEncodedURIComponent(encoded);
    if (!json) return null;
    const snapshot = JSON.parse(json) as GameSnapshot;
    if (!isSupportedSnapshotVersion(snapshot.v)) {
      console.warn(`[URL State] Unknown version: ${snapshot.v}`);
      return null;
    }
    return snapshot;
  } catch {
    return null;
  }
}

export function stripShareMetadataFromEncodedState(encoded: string): string {
  const snapshot = decodeGameState(encoded);
  if (!snapshot?.share) return encoded;

  const withoutShare: GameSnapshot = { ...snapshot };
  delete withoutShare.share;

  if (withoutShare.v !== STATE_VERSION_V1) {
    try {
      return encodeBinarySnapshot({
        ...withoutShare,
        v: STATE_VERSION_V3,
      });
    } catch (error) {
      console.warn('[URL State] Binary encode failed while stripping share metadata:', error);
    }
  }

  return LZString.compressToEncodedURIComponent(JSON.stringify(withoutShare));
}

function isSupportedSnapshotVersion(version: number): boolean {
  return version === STATE_VERSION_V1 || version === STATE_VERSION_V2 || version === STATE_VERSION_V3 || version === STATE_VERSION_V4;
}

// ---------------------------------------------------------------------------
// Binary v3 codec
// ---------------------------------------------------------------------------

const COMMAND_TAG: Record<string, number> = {
  q: 0,
  c: 1,
  r: 2,
  p: 3,
  ep: 4,
  s: 5,
  qr: 6,
  qw: 7,
  xa: 8,
  x: 9,
  w: 10,
  sf: 11,
  dp: 12,
  tr: 13,
  ct: 14,
};

const COMMAND_BY_TAG: Record<number, V2CommandType[0]> = {
  0: 'q',
  1: 'c',
  2: 'r',
  3: 'p',
  4: 'ep',
  5: 's',
  6: 'qr',
  7: 'qw',
  8: 'xa',
  9: 'x',
  10: 'w',
  11: 'sf',
  12: 'dp',
  13: 'tr',
  14: 'ct',
};

const LANE_TO_BINARY: Record<string, number> = {
  b: 0,
  s: 1,
  n: 2,
  r: 3,
  building: 0,
  ship: 1,
  colonist: 2,
  research: 3,
};

const BINARY_TO_LANE: Record<number, string> = {
  0: 'b',
  1: 's',
  2: 'n',
  3: 'r',
};

const PLANET_HAS_START_TURN = 1 << 0;
const PLANET_HAS_ABUNDANCE = 1 << 1;
const PLANET_HAS_SPACE = 1 << 2;
const PLANET_HAS_STARTING_POP = 1 << 3;
const PLANET_HAS_STARTING_STRUCTURES = 1 << 4;
const PLANET_HAS_EXPANSION_TRAVEL = 1 << 5;
const PLANET_HAS_EXPANSION_SOURCE = 1 << 6;
const PLANET_HAS_EXPANSION_DEPARTURE = 1 << 7;

const SHARE_HAS_NAME = 1 << 0;
const SHARE_HAS_AUTHOR = 1 << 1;
const SHARE_HAS_TIME = 1 << 2;
const PLANET_FLAG_MASK = PLANET_HAS_START_TURN
  | PLANET_HAS_ABUNDANCE
  | PLANET_HAS_SPACE
  | PLANET_HAS_STARTING_POP
  | PLANET_HAS_STARTING_STRUCTURES
  | PLANET_HAS_EXPANSION_TRAVEL
  | PLANET_HAS_EXPANSION_SOURCE
  | PLANET_HAS_EXPANSION_DEPARTURE;
const SHARE_FLAG_MASK = SHARE_HAS_NAME | SHARE_HAS_AUTHOR | SHARE_HAS_TIME;
const MAX_BINARY_PLANETS = 128;
const MAX_BINARY_COMMANDS = 20000;
const MAX_BINARY_STRING_BYTES = 2048;
const MAX_COMPACT_LANE_ENTRIES = 20000;
const MAX_COMPACT_QUANTITY = 1_000_000_000;
const MAX_COMPACT_WAIT_TURNS = 1_000_000;
const MAX_COMPACT_TRANSFERS = 500;
const COMPACT_ENTRY_IS_WAIT = 1 << 0;
const COMPACT_ENTRY_HAS_QTY = 1 << 1;
const COMPACT_ENTRY_ALLOW_SHORTFALL = 1 << 2; // only set when true, so ordinary links are unchanged

interface CompactPlanEntry {
  itemCode?: number;
  quantity?: number;
  allowShortfall?: boolean;
  waitTurns?: number;
}

type CompactLanePlan = CompactPlanEntry[];

interface CompactSharePlan {
  planets: V2CompactPlanetConfig[];
  research: CompactLanePlan;
  planetLanes: Array<Record<'building' | 'ship' | 'colonist', CompactLanePlan>>;
  transfers?: PlanetTransferInput[];
  share?: V2ShareMetadata;
}

const COMPACT_PLAN_LANES: Array<'building' | 'ship' | 'colonist'> = ['building', 'ship', 'colonist'];

function encodeBinarySnapshot(snapshot: GameSnapshot): string {
  const writer = new BinaryWriter();
  writer.writeByte(STATE_VERSION_V3);
  writer.writeVarint(snapshot.planets.length);
  snapshot.planets.forEach((planet) => writeBinaryPlanetConfig(writer, planet as V2CompactPlanetConfig));
  writer.writeVarint(snapshot.cmds.length);
  snapshot.cmds.forEach((command) => writeBinaryCommand(writer, command));
  writeBinaryShare(writer, snapshot.share);
  return `${BINARY_STATE_PREFIX}${bytesToBase64Url(writer.toUint8Array())}`;
}

function decodeBinarySnapshot(encoded: string): GameSnapshot | null {
  try {
    const reader = new BinaryReader(base64UrlToBytes(encoded.slice(BINARY_STATE_PREFIX.length)));
    const version = reader.readByte();
    if (version !== STATE_VERSION_V3) {
      console.warn(`[URL State] Unknown binary version: ${version}`);
      return null;
    }

    const planetCount = reader.readVarint();
    if (planetCount > MAX_BINARY_PLANETS) throw new Error(`Too many planets: ${planetCount}`);
    const planets = Array.from({ length: planetCount }, () => readBinaryPlanetConfig(reader));

    const commandCount = reader.readVarint();
    if (commandCount > MAX_BINARY_COMMANDS) throw new Error(`Too many commands: ${commandCount}`);
    const cmds = Array.from({ length: commandCount }, () => readBinaryCommand(reader));
    const share = readBinaryShare(reader);

    if (!reader.done()) {
      console.warn('[URL State] Binary snapshot has trailing bytes');
      return null;
    }

    const snapshot: GameSnapshot = {
      v: STATE_VERSION_V3,
      planets,
      cmds,
    };
    if (share) snapshot.share = share;
    return snapshot;
  } catch (error) {
    console.warn('[URL State] Binary decode failed:', error);
    return null;
  }
}

export function encodeCompactShareState(
  gameState: GameState,
  shareMetadata?: Partial<ShareMetadata> | null
): string {
  const plan = extractCompactSharePlan(gameState, shareMetadata);
  return encodeCompactSharePlan(plan);
}

function extractCompactSharePlan(
  gameState: GameState,
  shareMetadata?: Partial<ShareMetadata> | null
): CompactSharePlan {
  const planets = extractPlanetConfigs(gameState).map(compactPlanetConfigV2);
  const researchPlan = getGlobalResearchPlanView(gameState).snapshot.lane;
  const research = extractCompactEntries([
    ...researchPlan.completionHistory,
    ...(researchPlan.active ? [researchPlan.active] : []),
    ...researchPlan.pendingQueue,
  ]);

  const planetLanes = Array.from(gameState.planets.values()).map((planet) => {
    const finalTurn = planet.startTurn + (planet.timeline?.getTotalTurns() ?? 200) - 1;
    const finalState = planet.timeline?.getStateAtTurn(finalTurn) ?? planet;
    return {
      building: extractCompactEntries(getLaneView(finalState, 'building').entries),
      ship: extractCompactEntries(getLaneView(finalState, 'ship').entries),
      colonist: extractCompactEntries(getLaneView(finalState, 'colonist').entries),
    };
  });

  const transfers: PlanetTransferInput[] = (gameState.transfers ?? []).map((t) => ({
    sourcePlanetIndex: t.sourcePlanetIndex,
    destPlanetIndex: t.destPlanetIndex,
    shipId: t.shipId,
    shipCount: t.shipCount,
    departureTurn: t.departureTurn,
    travelTicks: t.travelTicks,
    cargo: normalizeTransportCargo(t.cargo),
  }));

  const share = compactShareMetadata(shareMetadata);
  const plan: CompactSharePlan = { planets, research, planetLanes };
  if (transfers.length > 0) plan.transfers = transfers;
  if (share) plan.share = share;
  return plan;
}

function extractCompactEntries(items: Array<{ itemId: string; quantity: number; turnsRemaining: number; status?: string; queuedTurn?: number; startTurn?: number; completionTurn?: number; eta?: number | null; isWait?: boolean; isAutoWait?: boolean; allowShortfall?: boolean }>): CompactLanePlan {
  const entries: CompactLanePlan = [];
  for (const item of items) {
    if (item.isAutoWait) continue;
    if (item.isWait || item.itemId === '__wait__') {
      const waitTurns = getCompactWaitTurns(item);
      if (waitTurns > 0) entries.push({ waitTurns });
      continue;
    }
    const itemCode = V2_ITEM_CODE[item.itemId];
    if (itemCode === undefined) continue;
    entries.push(item.allowShortfall ? { itemCode, quantity: item.quantity, allowShortfall: true } : { itemCode, quantity: item.quantity });
  }
  return entries;
}

function getCompactWaitTurns(item: { turnsRemaining: number; status?: string; queuedTurn?: number; startTurn?: number; completionTurn?: number; eta?: number | null }): number {
  const start = item.startTurn ?? item.queuedTurn;
  const end = item.completionTurn ?? item.eta ?? undefined;

  // startTurn is the first-tick turn (same for Phase 2a; currentTurn+1 for Phase 2b).
  // completionTurn/eta is the last-tick turn. Both ends are inclusive, so duration = end - start + 1.
  if (item.status === 'completed' && start !== undefined && end !== undefined && end >= start) {
    return Math.max(1, end - start + 1);
  }

  // Pending projected rows use inclusive display windows — same formula.
  if (item.status === 'pending' && start !== undefined && end !== undefined && end >= start) {
    return end - start + 1;
  }

  // Active rows: eta is the last-tick turn, startTurn is the first-tick turn.
  if (item.status === 'active' && start !== undefined && end !== undefined && end >= start) {
    return end - start + 1;
  }

  return item.turnsRemaining || 0;
}

function encodeCompactSharePlan(plan: CompactSharePlan): string {
  const writer = new BinaryWriter();
  writer.writeByte(STATE_VERSION_V4);
  writer.writeVarint(plan.planets.length);
  plan.planets.forEach((planet) => writeBinaryPlanetConfig(writer, planet));
  writeCompactLanePlan(writer, plan.research);
  writer.writeVarint(plan.planetLanes.length);
  plan.planetLanes.forEach((planet) => {
    COMPACT_PLAN_LANES.forEach((laneId) => writeCompactLanePlan(writer, planet[laneId]));
  });
  writeBinaryShare(writer, plan.share);
  if (plan.transfers && plan.transfers.length > 0) {
    writer.writeVarint(plan.transfers.length);
    plan.transfers.forEach((transfer) => writeBinaryTransferPayload(writer, transfer));
  }
  return `${COMPACT_SHARE_PREFIX}${bytesToBase64Url(writer.toUint8Array())}`;
}

function decodeCompactShareSnapshot(encoded: string): GameSnapshot | null {
  try {
    const reader = new BinaryReader(base64UrlToBytes(encoded.slice(COMPACT_SHARE_PREFIX.length)));
    const version = reader.readByte();
    if (version !== STATE_VERSION_V4) {
      console.warn(`[URL State] Unknown compact share version: ${version}`);
      return null;
    }

    const planetCount = reader.readVarint();
    if (planetCount < 1 || planetCount > MAX_BINARY_PLANETS) throw new Error(`Invalid planet count: ${planetCount}`);
    const planets = Array.from({ length: planetCount }, () => readBinaryPlanetConfig(reader));
    const research = readCompactLanePlan(reader);
    const lanePlanetCount = reader.readVarint();
    if (lanePlanetCount !== planetCount) throw new Error(`Lane planet count mismatch: ${lanePlanetCount}`);

    const planetLanes = Array.from({ length: lanePlanetCount }, () => {
      return {
        building: readCompactLanePlan(reader),
        ship: readCompactLanePlan(reader),
        colonist: readCompactLanePlan(reader),
      };
    });
    const share = readBinaryShare(reader);
    let transfers: PlanetTransferInput[] = [];
    if (!reader.done()) {
      const transferCount = reader.readVarint();
      if (transferCount > MAX_COMPACT_TRANSFERS) throw new Error(`Too many compact transfers: ${transferCount}`);
      transfers = Array.from({ length: transferCount }, () => readBinaryTransferPayload(reader));
    }

    if (!reader.done()) {
      console.warn('[URL State] Compact share has trailing bytes');
      return null;
    }

    const cmds = compactPlanToCommands(planets, research, planetLanes, transfers);
    const snapshot: GameSnapshot = {
      v: STATE_VERSION_V4,
      planets,
      cmds,
    };
    if (share) snapshot.share = share;
    return snapshot;
  } catch (error) {
    console.warn('[URL State] Compact share decode failed:', error);
    return null;
  }
}

function writeCompactLanePlan(writer: BinaryWriter, entries: CompactLanePlan): void {
  if (entries.length > MAX_COMPACT_LANE_ENTRIES) throw new Error(`Too many compact lane entries: ${entries.length}`);
  writer.writeVarint(entries.length);
  for (const entry of entries) {
    if (entry.waitTurns !== undefined) {
      if (entry.waitTurns <= 0 || entry.waitTurns > MAX_COMPACT_WAIT_TURNS) throw new Error(`Invalid wait turns: ${entry.waitTurns}`);
      writer.writeByte(COMPACT_ENTRY_IS_WAIT);
      writer.writeVarint(entry.waitTurns);
      continue;
    }

    const itemCode = entry.itemCode;
    if (itemCode === undefined || !V2_ITEM_IDS[itemCode]) throw new Error(`Invalid compact item code: ${itemCode}`);
    const quantity = entry.quantity ?? 1;
    if (quantity <= 0 || quantity > MAX_COMPACT_QUANTITY) throw new Error(`Invalid quantity: ${quantity}`);
    const flags = (quantity === 1 ? 0 : COMPACT_ENTRY_HAS_QTY) | (entry.allowShortfall ? COMPACT_ENTRY_ALLOW_SHORTFALL : 0);
    writer.writeByte(flags);
    writer.writeVarint(itemCode);
    if (quantity !== 1) writer.writeVarint(quantity);
  }
}

function readCompactLanePlan(reader: BinaryReader): CompactLanePlan {
  const count = reader.readVarint();
  if (count > MAX_COMPACT_LANE_ENTRIES) throw new Error(`Too many compact lane entries: ${count}`);
  const entries: CompactLanePlan = [];
  for (let i = 0; i < count; i++) {
    const flags = reader.readByte();
    const knownFlags = COMPACT_ENTRY_IS_WAIT | COMPACT_ENTRY_HAS_QTY | COMPACT_ENTRY_ALLOW_SHORTFALL;
    if ((flags & ~knownFlags) !== 0) throw new Error(`Unknown compact entry flags: ${flags}`);
    if ((flags & COMPACT_ENTRY_IS_WAIT) !== 0) {
      if ((flags & ~COMPACT_ENTRY_IS_WAIT) !== 0) throw new Error(`Invalid wait flags: ${flags}`);
      const waitTurns = reader.readVarint();
      if (waitTurns <= 0 || waitTurns > MAX_COMPACT_WAIT_TURNS) throw new Error(`Invalid wait turns: ${waitTurns}`);
      entries.push({ waitTurns });
      continue;
    }

    const itemCode = reader.readVarint();
    if (!V2_ITEM_IDS[itemCode]) throw new Error(`Unknown compact item code: ${itemCode}`);
    const quantity = (flags & COMPACT_ENTRY_HAS_QTY) !== 0 ? reader.readVarint() : 1;
    if (quantity <= 0 || quantity > MAX_COMPACT_QUANTITY) throw new Error(`Invalid quantity: ${quantity}`);
    entries.push((flags & COMPACT_ENTRY_ALLOW_SHORTFALL) !== 0 ? { itemCode, quantity, allowShortfall: true } : { itemCode, quantity });
  }
  return entries;
}

function compactPlanToCommands(
  planets: V2CompactPlanetConfig[],
  research: CompactLanePlan,
  planetLanes: Array<Record<'building' | 'ship' | 'colonist', CompactLanePlan>>,
  transfers: PlanetTransferInput[] = []
): V2CommandType[] {
  const cmds: V2CommandType[] = [];
  appendCompactResearchCommands(cmds, research);
  if (planetLanes[0]) {
    COMPACT_PLAN_LANES.forEach((laneId) => appendCompactLaneCommands(cmds, 0, laneId, planetLanes[0][laneId]));
  }
  for (let i = 1; i < planets.length; i++) {
    cmds.push(['p', planets[i]]);
    if (planetLanes[i]) {
      COMPACT_PLAN_LANES.forEach((laneId) => appendCompactLaneCommands(cmds, i, laneId, planetLanes[i][laneId]));
    }
  }
  const orderedTransfers = [...transfers].sort((a, b) => a.departureTurn - b.departureTurn);
  for (const transfer of orderedTransfers) {
    const cargo = normalizeTransportCargo(transfer.cargo);
    cmds.push([
      'tr',
      transfer.sourcePlanetIndex,
      transfer.destPlanetIndex,
      TRANSPORT_SHIP_TO_CODE[transfer.shipId],
      transfer.shipCount,
      transfer.departureTurn,
      transfer.travelTicks,
      cargo.metal,
      cargo.mineral,
      cargo.food,
      cargo.energy,
      cargo.workers,
      cargo.soldiers,
      cargo.scientists,
    ]);
  }
  return cmds;
}

/** Replay assigns a seqId to every q / w / qr / qw command, in order. */
function countSeqCommands(cmds: V2CommandType[]): number {
  return cmds.filter((cmd) => cmd[0] === 'q' || cmd[0] === 'w' || cmd[0] === 'qr' || cmd[0] === 'qw').length;
}

function appendCompactResearchCommands(cmds: V2CommandType[], entries: CompactLanePlan): void {
  for (const entry of entries) {
    if (entry.waitTurns !== undefined) {
      cmds.push(['qw', entry.waitTurns]);
    } else if (entry.itemCode !== undefined) {
      cmds.push(['qr', entry.itemCode]);
    }
  }
}

function appendCompactLaneCommands(
  cmds: V2CommandType[],
  planetIdx: number,
  laneId: 'building' | 'ship' | 'colonist',
  entries: CompactLanePlan
): void {
  const laneCode = V2_LANE_ENC[laneId];
  for (const entry of entries) {
    if (entry.waitTurns !== undefined) {
      cmds.push(['w', planetIdx, laneCode, entry.waitTurns]);
    } else if (entry.itemCode !== undefined) {
      cmds.push(['q', planetIdx, entry.itemCode, entry.quantity ?? 1]);
      if (entry.allowShortfall) cmds.push(['sf', planetIdx, laneCode, countSeqCommands(cmds)]);
    }
  }
}

function writeBinaryPlanetConfig(writer: BinaryWriter, compact: V2CompactPlanetConfig): void {
  writer.writeString(compact.n);
  let flags = 0;
  if (compact.st !== undefined) flags |= PLANET_HAS_START_TURN;
  if (compact.a !== undefined) flags |= PLANET_HAS_ABUNDANCE;
  if (compact.s !== undefined) flags |= PLANET_HAS_SPACE;
  if (compact.p !== undefined) flags |= PLANET_HAS_STARTING_POP;
  if (compact.b !== undefined) flags |= PLANET_HAS_STARTING_STRUCTURES;
  if (compact.tc !== undefined) flags |= PLANET_HAS_EXPANSION_TRAVEL;
  if (compact.o !== undefined) flags |= PLANET_HAS_EXPANSION_SOURCE;
  if (compact.d !== undefined) flags |= PLANET_HAS_EXPANSION_DEPARTURE;
  writer.writeByte(flags);

  if (compact.st !== undefined) writer.writeVarint(compact.st);
  if (compact.a !== undefined) compact.a.forEach((value) => writer.writeScaledNumber(value));
  if (compact.s !== undefined) {
    writer.writeVarint(compact.s[0]);
    writer.writeVarint(compact.s[1]);
  }
  if (compact.p !== undefined) writer.writeVarint(compact.p);
  if (compact.b !== undefined) compact.b.forEach((value) => writer.writeVarint(value));
  if (compact.tc !== undefined) {
    writer.writeVarint(compact.tc);
    if (compact.tc === EXPANSION_CODE_INVASION) {
      writer.writeVarint(compact.tt ?? DEFAULT_TRAVEL_TICKS);
      writer.writeVarint(compact.sc ?? 1);
    }
  }
  if (compact.o !== undefined) writer.writeVarint(compact.o);
  if (compact.d !== undefined) writer.writeVarint(compact.d);
}

function readBinaryPlanetConfig(reader: BinaryReader): V2CompactPlanetConfig {
  const compact: V2CompactPlanetConfig = { n: reader.readString() };
  const flags = reader.readByte();
  if ((flags & ~PLANET_FLAG_MASK) !== 0) throw new Error(`Unknown planet flags: ${flags}`);

  if (flags & PLANET_HAS_START_TURN) compact.st = reader.readVarint();
  if (flags & PLANET_HAS_ABUNDANCE) {
    compact.a = [
      reader.readScaledNumber(),
      reader.readScaledNumber(),
      reader.readScaledNumber(),
      reader.readScaledNumber(),
      reader.readScaledNumber(),
    ];
  }
  if (flags & PLANET_HAS_SPACE) compact.s = [reader.readVarint(), reader.readVarint()];
  if (flags & PLANET_HAS_STARTING_POP) compact.p = reader.readVarint();
  if (flags & PLANET_HAS_STARTING_STRUCTURES) {
    compact.b = [reader.readVarint(), reader.readVarint(), reader.readVarint(), reader.readVarint()];
  }
  if (flags & PLANET_HAS_EXPANSION_TRAVEL) {
    compact.tc = reader.readVarint();
    if (compact.tc === EXPANSION_CODE_INVASION) {
      compact.tt = reader.readVarint();
      compact.sc = reader.readVarint();
    }
  }
  if (flags & PLANET_HAS_EXPANSION_SOURCE) compact.o = reader.readVarint();
  if (flags & PLANET_HAS_EXPANSION_DEPARTURE) compact.d = reader.readVarint();

  return compact;
}

function writeBinaryTransferPayload(writer: BinaryWriter, transfer: PlanetTransferInput): void {
  writer.writeVarint(transfer.sourcePlanetIndex);
  writer.writeVarint(transfer.destPlanetIndex);
  writer.writeByte(TRANSPORT_SHIP_TO_CODE[transfer.shipId]);
  writer.writeVarint(transfer.shipCount);
  writer.writeVarint(transfer.departureTurn);
  writer.writeVarint(transfer.travelTicks);
  const cargo = normalizeTransportCargo(transfer.cargo);
  let mask = 0;
  TRANSPORT_CARGO_KEYS.forEach((key, idx) => {
    if (cargo[key] > 0) mask |= 1 << idx;
  });
  writer.writeByte(mask);
  TRANSPORT_CARGO_KEYS.forEach((key, idx) => {
    if (mask & (1 << idx)) writer.writeVarint(cargo[key]);
  });
}

function readBinaryTransferPayload(reader: BinaryReader): PlanetTransferInput {
  const sourcePlanetIndex = reader.readVarint();
  const destPlanetIndex = reader.readVarint();
  const shipCode = reader.readByte();
  const shipId = TRANSPORT_SHIP_FROM_CODE[shipCode];
  if (!shipId) throw new Error(`Unknown transport ship code: ${shipCode}`);
  const shipCount = reader.readVarint();
  const departureTurn = reader.readVarint();
  const travelTicks = reader.readVarint();
  const mask = reader.readByte();
  if ((mask & ~0x7f) !== 0) throw new Error(`Unknown transfer cargo mask: ${mask}`);
  const cargo: TransportCargo = createEmptyTransportCargo();
  TRANSPORT_CARGO_KEYS.forEach((key, idx) => {
    if (mask & (1 << idx)) cargo[key] = reader.readVarint();
  });
  return { sourcePlanetIndex, destPlanetIndex, shipId, shipCount, departureTurn, travelTicks, cargo };
}

function writeBinaryCommand(writer: BinaryWriter, command: CommandType): void {
  const type = command[0];
  const tag = COMMAND_TAG[type];
  if (tag === undefined) throw new Error(`Unsupported command type: ${type}`);
  writer.writeByte(tag);

  switch (type) {
    case 'q': {
      if (typeof command[3] === 'string') {
        const itemCode = V2_ITEM_CODE[command[3] as string];
        if (itemCode === undefined) throw new Error(`Unknown item id: ${command[3]}`);
        writer.writeVarint(command[1] as number);
        writer.writeVarint(itemCode);
        writer.writeVarint(command[4] as number);
      } else {
        writer.writeVarint(command[1] as number);
        writer.writeVarint(command[2] as number);
        writer.writeVarint(command[3] as number);
      }
      break;
    }
    case 'w': {
      writer.writeVarint(command[1] as number);
      writer.writeByte(laneToBinaryCode(command[2] as string));
      writer.writeVarint(command[3] as number);
      break;
    }
    case 'sf':
    case 'c': {
      if (typeof command[3] !== 'number') throw new Error('Legacy cancel commands cannot be binary encoded');
      writer.writeVarint(command[1] as number);
      writer.writeByte(laneToBinaryCode(command[2] as string));
      writer.writeVarint(command[3] as number);
      break;
    }
    case 'r': {
      if (typeof command[3] !== 'number') throw new Error('Legacy reorder commands cannot be binary encoded');
      writer.writeVarint(command[1] as number);
      writer.writeByte(laneToBinaryCode(command[2] as string));
      writer.writeVarint(command[3] as number);
      writer.writeVarint(command[4] as number);
      break;
    }
    case 'p': {
      writeBinaryPlanetConfig(writer, command[1] as V2CompactPlanetConfig);
      break;
    }
    case 'ep': {
      writer.writeVarint(command[1] as number);
      writeBinaryPlanetConfig(writer, command[2] as V2CompactPlanetConfig);
      break;
    }
    case 's':
    case 'x':
    case 'dp':
    case 'ct': {
      writer.writeVarint(command[1] as number);
      break;
    }
    case 'tr': {
      const shipId = TRANSPORT_SHIP_FROM_CODE[command[3] as number];
      if (!shipId) throw new Error(`Unknown transport ship code: ${command[3]}`);
      writeBinaryTransferPayload(writer, {
        sourcePlanetIndex: command[1] as number,
        destPlanetIndex: command[2] as number,
        shipId,
        shipCount: command[4] as number,
        departureTurn: command[5] as number,
        travelTicks: command[6] as number,
        cargo: {
          metal: command[7] as number,
          mineral: command[8] as number,
          food: command[9] as number,
          energy: command[10] as number,
          workers: command[11] as number,
          soldiers: command[12] as number,
          scientists: command[13] as number,
        },
      });
      break;
    }
    case 'qr': {
      const itemRef = command[1];
      const itemCode = typeof itemRef === 'number' ? itemRef : V2_ITEM_CODE[itemRef as string];
      if (itemCode === undefined) throw new Error(`Unknown research item id: ${itemRef}`);
      writer.writeVarint(itemCode);
      break;
    }
    case 'qw': {
      writer.writeVarint(command[1] as number);
      break;
    }
    case 'xa':
      break;
    default:
      throw new Error(`Unsupported command type: ${type}`);
  }
}

function readBinaryCommand(reader: BinaryReader): V2CommandType {
  const tag = reader.readByte();
  const type = COMMAND_BY_TAG[tag];
  if (!type) throw new Error(`Unknown binary command tag: ${tag}`);

  switch (type) {
    case 'q':
      return ['q', reader.readVarint(), reader.readVarint(), reader.readVarint()];
    case 'w':
      return ['w', reader.readVarint(), binaryCodeToLane(reader.readByte()), reader.readVarint()];
    case 'c':
      return ['c', reader.readVarint(), binaryCodeToLane(reader.readByte()), reader.readVarint()];
    case 'sf':
      return ['sf', reader.readVarint(), binaryCodeToLane(reader.readByte()), reader.readVarint()];
    case 'r':
      return ['r', reader.readVarint(), binaryCodeToLane(reader.readByte()), reader.readVarint(), reader.readVarint()];
    case 'p':
      return ['p', readBinaryPlanetConfig(reader)];
    case 'ep':
      return ['ep', reader.readVarint(), readBinaryPlanetConfig(reader)];
    case 's':
      return ['s', reader.readVarint()];
    case 'qr':
      return ['qr', reader.readVarint()];
    case 'qw':
      return ['qw', reader.readVarint()];
    case 'xa':
      return ['xa'];
    case 'x':
      return ['x', reader.readVarint()];
    case 'dp':
      return ['dp', reader.readVarint()];
    case 'ct':
      return ['ct', reader.readVarint()];
    case 'tr': {
      const payload = readBinaryTransferPayload(reader);
      return [
        'tr',
        payload.sourcePlanetIndex,
        payload.destPlanetIndex,
        TRANSPORT_SHIP_TO_CODE[payload.shipId],
        payload.shipCount,
        payload.departureTurn,
        payload.travelTicks,
        payload.cargo.metal,
        payload.cargo.mineral,
        payload.cargo.food,
        payload.cargo.energy,
        payload.cargo.workers,
        payload.cargo.soldiers,
        payload.cargo.scientists,
      ];
    }
    default:
      throw new Error(`Unsupported binary command type: ${type}`);
  }
}

function writeBinaryShare(writer: BinaryWriter, share: V2ShareMetadata | undefined): void {
  let flags = 0;
  if (share?.n) flags |= SHARE_HAS_NAME;
  if (share?.a) flags |= SHARE_HAS_AUTHOR;
  if (share?.t) flags |= SHARE_HAS_TIME;
  writer.writeByte(flags);
  if (share?.n) writer.writeString(share.n);
  if (share?.a) writer.writeString(share.a);
  if (share?.t) writer.writeString(share.t);
}

function readBinaryShare(reader: BinaryReader): V2ShareMetadata | undefined {
  const flags = reader.readByte();
  if (flags === 0) return undefined;
  if ((flags & ~SHARE_FLAG_MASK) !== 0) throw new Error(`Unknown share flags: ${flags}`);
  const share: V2ShareMetadata = {};
  if (flags & SHARE_HAS_NAME) share.n = reader.readString();
  if (flags & SHARE_HAS_AUTHOR) share.a = reader.readString();
  if (flags & SHARE_HAS_TIME) share.t = reader.readString();
  return share;
}

function laneToBinaryCode(lane: string): number {
  const code = LANE_TO_BINARY[lane];
  if (code === undefined) throw new Error(`Unknown lane: ${lane}`);
  return code;
}

function binaryCodeToLane(code: number): string {
  const lane = BINARY_TO_LANE[code];
  if (lane === undefined) throw new Error(`Unknown lane code: ${code}`);
  return lane;
}

class BinaryWriter {
  private bytes: number[] = [];
  private textEncoder = new TextEncoder();

  writeByte(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error(`Invalid byte: ${value}`);
    this.bytes.push(value);
  }

  writeVarint(value: number): void {
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid varint: ${value}`);
    let remaining = Math.floor(value);
    do {
      const byte = remaining % 128;
      remaining = Math.floor(remaining / 128);
      this.bytes.push(remaining > 0 ? byte | 0x80 : byte);
    } while (remaining > 0);
  }

  writeScaledNumber(value: number): void {
    const scaled = Math.round(value * 100);
    if (Number.isFinite(value) && scaled >= 0 && Math.abs(value * 100 - scaled) < 1e-9) {
      this.writeByte(0);
      this.writeVarint(scaled);
      return;
    }

    this.writeByte(1);
    const buffer = new ArrayBuffer(8);
    new DataView(buffer).setFloat64(0, value, true);
    this.writeBytes(new Uint8Array(buffer));
  }

  writeString(value: string): void {
    const encoded = this.textEncoder.encode(value);
    this.writeVarint(encoded.length);
    this.writeBytes(encoded);
  }

  writeBytes(bytes: Uint8Array): void {
    bytes.forEach((byte) => this.bytes.push(byte));
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

class BinaryReader {
  private offset = 0;
  private textDecoder = new TextDecoder();

  constructor(private bytes: Uint8Array) {}

  readByte(): number {
    if (this.offset >= this.bytes.length) throw new Error('Unexpected end of binary payload');
    return this.bytes[this.offset++];
  }

  readVarint(): number {
    let value = 0;
    let multiplier = 1;

    for (let i = 0; i < 10; i++) {
      const byte = this.readByte();
      value += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) return value;
      multiplier *= 128;
    }

    throw new Error('Varint is too long');
  }

  readScaledNumber(): number {
    const mode = this.readByte();
    if (mode === 0) return this.readVarint() / 100;
    if (mode !== 1) throw new Error(`Unknown number mode: ${mode}`);

    const start = this.offset;
    const end = start + 8;
    if (end > this.bytes.length) throw new Error('Unexpected end of float64');
    this.offset = end;
    return new DataView(this.bytes.buffer, this.bytes.byteOffset + start, 8).getFloat64(0, true);
  }

  readString(): string {
    const length = this.readVarint();
    if (length > MAX_BINARY_STRING_BYTES) throw new Error(`String is too long: ${length}`);
    const start = this.offset;
    const end = start + length;
    if (end > this.bytes.length) throw new Error('Unexpected end of string');
    this.offset = end;
    return this.textDecoder.decode(this.bytes.slice(start, end));
  }

  done(): boolean {
    return this.offset === this.bytes.length;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
  }
  const base64 = typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = typeof atob === 'function'
    ? atob(base64)
    : Buffer.from(base64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function normaliseShareMetadata(
  metadata?: Partial<ShareMetadata> | null
): ShareMetadata | null {
  if (!metadata) return null;

  const name = cleanShareField(metadata.name, 80);
  const author = cleanShareField(metadata.author, 60);
  const sharedAt = cleanShareField(metadata.sharedAt, 40) || new Date().toISOString();

  if (!name && !author) return null;
  return {
    name: name || 'Shared build list',
    author: author || 'Unknown commander',
    sharedAt,
  };
}

function compactShareMetadata(
  metadata?: Partial<ShareMetadata> | null
): V2ShareMetadata | undefined {
  const normalized = normaliseShareMetadata(metadata);
  if (!normalized) return undefined;
  return {
    n: normalized.name,
    a: normalized.author,
    t: normalized.sharedAt,
  };
}

function cleanShareField(value: string | undefined, maxLength: number): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

export function getShareMetadataFromSnapshot(snapshot: GameSnapshot): ShareMetadata | null {
  const share = snapshot.share;
  if (!share) return null;
  return normaliseShareMetadata({
    name: share.n,
    author: share.a,
    sharedAt: share.t,
  });
}

// ---------------------------------------------------------------------------
// URL / LocalStorage persistence
// ---------------------------------------------------------------------------

export function saveStateToURL(
  planets: PlanetConfig[],
  commands: V2CommandType[]
): void {
  if (typeof window === 'undefined') return;
  const encoded = encodeGameState(planets, commands);
  saveEncodedStateToURL(encoded);
}

export function buildShareURL(encoded: string): string {
  if (typeof window === 'undefined') return `#${STATE_HASH_PREFIX}${encoded}`;
  const url = new URL('/', window.location.origin);
  url.hash = `${STATE_HASH_PREFIX}${encoded}`;
  return url.toString();
}

export function buildCompactShareURL(encoded: string): string {
  const compactPayload = encoded.startsWith(COMPACT_SHARE_PREFIX)
    ? encoded.slice(COMPACT_SHARE_PREFIX.length)
    : encoded;
  if (typeof window === 'undefined') return `#${COMPACT_SHARE_HASH_PREFIX}${compactPayload}`;
  const url = new URL('/', window.location.origin);
  url.hash = `${COMPACT_SHARE_HASH_PREFIX}${compactPayload}`;
  return url.toString();
}

export function saveEncodedStateToURL(encoded: string): void {
  if (typeof window === 'undefined') return;
  const url = buildShareURL(encoded);
  try {
    window.history.replaceState(window.history.state, '', url);
  } catch {
    window.location.hash = `${STATE_HASH_PREFIX}${encoded}`;
  }
  try {
    window.localStorage.setItem('florent_save', encoded);
  } catch { /* ignore */ }
}

export function getEncodedStateFromURL(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const compactQuery = params.get('q');
  if (compactQuery) {
    return compactQuery.startsWith(COMPACT_SHARE_PREFIX)
      ? compactQuery
      : `${COMPACT_SHARE_PREFIX}${compactQuery}`;
  }
  const stateQuery = params.get('state');
  if (stateQuery) {
    return stateQuery;
  }
  const hash = window.location.hash;
  if (!hash) return null;
  if (hash.startsWith(`#${COMPACT_SHARE_HASH_PREFIX}`)) {
    return `${COMPACT_SHARE_PREFIX}${hash.substring(COMPACT_SHARE_HASH_PREFIX.length + 1)}`;
  }
  if (hash.startsWith(`#${STATE_HASH_PREFIX}`)) {
    return hash.substring(STATE_HASH_PREFIX.length + 1);
  }
  return null;
}

export function loadStateFromURL(): GameSnapshot | null {
  if (typeof window === 'undefined') return null;
  const encoded = getEncodedStateFromURL();
  return encoded ? decodeGameState(encoded) : null;
}

export function loadStateFromLocalStorage(): GameSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const encoded = window.localStorage.getItem('florent_save');
    if (!encoded) return null;
    return decodeGameState(encoded);
  } catch {
    return null;
  }
}

export function clearStateFromURL(): void {
  if (typeof window === 'undefined') return;
  const url = new URL('/', window.location.origin);
  try {
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    window.location.hash = '';
  }
  try { window.localStorage.removeItem('florent_save'); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Command replay
// ---------------------------------------------------------------------------

/** A recorded queue step that the current game rules rejected during replay. */
export interface ReplayDrop {
  planetIndex: number;
  itemId: string;
  quantity: number;
  reason: string;
}

/**
 * Replay recorded commands to reconstruct game state.
 * Handles both v1 and v2 snapshots.
 * Rejected queue steps are skipped (later steps still replay) and reported via onDrop.
 */
export function replayCommands(
  initialGameState: GameState,
  commands: CommandType[],
  onDrop?: (drop: ReplayDrop) => void
): GameState {
  let gameState = initialGameState;
  // seqId counter: increments for every 'q' command in order
  let seqCounter = 0;
  // maps seqId → deterministic entry ID used on replay
  const seqToEntryId = new Map<number, string>();
  let transferSeqCounter = 0;
  const transferSeqToId = new Map<number, string>();

  // Per-planet batch management: open a batch on first queue command for each planet,
  // flush it before any repackQueue call (r commands), close all at the end.
  // This reduces N timeline recomputes per planet to 1.
  const planetBatchOpen = new Map<string, boolean>();
  let cachedResearchCompletionTurns: Map<string, number> | null = null;
  const getCachedResearchTurns = (): Map<string, number> => {
    if (!cachedResearchCompletionTurns) {
      cachedResearchCompletionTurns = getResearchCompletionTurns(gameState);
    }
    return cachedResearchCompletionTurns;
  };
  const invalidateResearchCache = (): void => {
    cachedResearchCompletionTurns = null;
  };

  const getPlanetId = (planetIdx: number): string | undefined =>
    Array.from(gameState.planets.keys())[planetIdx];

  const ensureBatch = (planetId: string): void => {
    if (!planetBatchOpen.get(planetId)) {
      const planet = gameState.planets.get(planetId);
      if (planet?.timeline) {
        planet.timeline.beginBatch();
        planetBatchOpen.set(planetId, true);
      }
    }
  };

  const flushPlanetBatch = (planetId: string): void => {
    if (planetBatchOpen.get(planetId)) {
      const planet = gameState.planets.get(planetId);
      if (planet?.timeline) {
        planet.timeline.endBatch();
        planetBatchOpen.set(planetId, false);
      }
    }
  };

  const flushAllBatches = (): void => {
    for (const [planetId] of planetBatchOpen) {
      flushPlanetBatch(planetId);
    }
  };

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    const type = cmd[0];

    try {
      switch (type) {
        case 'q': {
          seqCounter++;
          const deterministicId = `__s${seqCounter}`;
          seqToEntryId.set(seqCounter, deterministicId);

          let planetIdx: number, itemId: string, qty: number;
          if (typeof cmd[3] === 'string') {
            // v1: ['q', planetIdx, turn, itemId, qty]
            [, planetIdx, , itemId, qty] = cmd as ['q', number, number, string, number];
          } else {
            // v2: ['q', planetIdx, itemCode, qty]
            const itemCode = cmd[2] as number;
            itemId = V2_ITEM_IDS[itemCode] ?? '';
            planetIdx = cmd[1] as number;
            qty = cmd[3] as number;
          }
          if (!itemId) break;

          const planetId = getPlanetId(planetIdx);
          if (!planetId) break;
          const planet = gameState.planets.get(planetId);
          if (planet?.timeline) {
            ensureBatch(planetId);
            const controller = new GameController(planet, planet.timeline);
            const researchGate = getLocalResearchGateForItem(
              gameState,
              itemId,
              planet.startTurn,
              getDefs(),
              getCachedResearchTurns(),
            );
            let result = controller.queueItem(planet.startTurn, itemId, qty, {
              preserveId: deterministicId,
              completedResearch: researchGate.completedResearch,
              scheduledResearch: researchGate.scheduledResearch,
              blockedResearch: researchGate.blockedResearch,
              minStartTurn: researchGate.minStartTurn,
            });
            // Keep legacy plans intact when game rules tighten (e.g. new prereqs, costs,
            // or energy changes): force-queue so planDiagnostics highlights what needs fixing
            // instead of dropping the item. Duplicate unique items (PLANET_LIMIT_REACHED)
            // still skip cleanly via onDrop so old homeworld lab saves stay compatible.
            if (!result.success && result.reason && result.reason !== 'PLANET_LIMIT_REACHED' && result.reason !== 'INVALID_LANE') {
              result = controller.queueItem(planet.startTurn, itemId, qty, {
                force: true,
                preserveId: deterministicId,
                completedResearch: researchGate.completedResearch,
                scheduledResearch: researchGate.scheduledResearch,
                blockedResearch: researchGate.blockedResearch,
                minStartTurn: researchGate.minStartTurn,
              });
            }
            if (!result.success) {
              onDrop?.({ planetIndex: planetIdx, itemId, quantity: qty, reason: result.reason ?? 'REJECTED' });
            }
          }
          break;
        }

        case 'w': {
          seqCounter++;
          const deterministicId = `__s${seqCounter}`;
          seqToEntryId.set(seqCounter, deterministicId);
          const planetIdx = cmd[1] as number;
          const laneId = V2_LANE_DEC[cmd[2] as string] ?? (cmd[2] as LaneId);
          const turns = cmd[3] as number;
          const planetId = getPlanetId(planetIdx);
          if (!planetId) break;
          const planet = gameState.planets.get(planetId);
          if (planet?.timeline && laneId !== 'research') {
            ensureBatch(planetId);
            const controller = new GameController(planet, planet.timeline);
            controller.queueWaitItem(planet.startTurn, laneId, turns, false, {
              preserveId: deterministicId,
            });
          }
          break;
        }

        case 'c': {
          let planetIdx: number, laneId: LaneId, entryId: string;
          if (typeof cmd[3] === 'string') {
            // v1: ['c', planetIdx, laneId, entryId]
            [, planetIdx, laneId, entryId] = cmd as ['c', number, LaneId, string];
          } else {
            // v2: ['c', planetIdx, laneCode, seqId]
            const seqId = cmd[3] as number;
            laneId = V2_LANE_DEC[cmd[2] as string] ?? (cmd[2] as LaneId);
            entryId = seqToEntryId.get(seqId) ?? '';
            planetIdx = cmd[1] as number;
          }
          if (!entryId) break;

          if (laneId === 'research') {
            gameState = refreshLocalResearchGates(cancelGlobalResearch(gameState, entryId));
            invalidateResearchCache();
            break;
          }

          const planetId = getPlanetId(planetIdx);
          if (!planetId) break;
          const planet = gameState.planets.get(planetId);
          if (planet?.timeline) {
            ensureBatch(planetId);
            const controller = new GameController(planet, planet.timeline);
            controller.cancelPlannedItem(laneId, entryId);
          }
          break;
        }

        case 'sf': {
          const laneId: LaneId = V2_LANE_DEC[cmd[2] as string] ?? (cmd[2] as LaneId);
          const entryId = seqToEntryId.get(cmd[3] as number) ?? '';
          const planetId = getPlanetId(cmd[1] as number);
          const planet = planetId ? gameState.planets.get(planetId) : undefined;
          if (!entryId || !planetId || !planet?.timeline || laneId === 'research') break;
          ensureBatch(planetId);
          new GameController(planet, planet.timeline).setAllowShortfall(planet.startTurn, laneId, entryId, true);
          break;
        }

        case 'r': {
          // reorder — v2: ['r', planetIdx, laneCode, seqId, newIdx]
          const planetIdx = cmd[1] as number;
          const laneCode = cmd[2] as string;
          const laneId: LaneId = V2_LANE_DEC[laneCode] ?? (laneCode as LaneId);
          const seqId = cmd[3] as number;
          const newIdx = cmd[4] as number;
          const entryId = seqToEntryId.get(seqId) ?? '';
          if (!entryId) break;

          if (laneId === 'research') {
            gameState = refreshLocalResearchGates(reorderGlobalResearch(gameState, entryId, newIdx));
            invalidateResearchCache();
            break;
          }

          const planetId = getPlanetId(planetIdx);
          if (!planetId) break;
          const planet = gameState.planets.get(planetId);
          if (planet?.timeline) {
            // reorderQueueItem only reads planTurn — safe inside batch
            ensureBatch(planetId);
            const controller = new GameController(planet, planet.timeline);
            controller.reorderQueueItem(planet.startTurn, laneId, entryId, newIdx);
            // repackQueue reads future turns — flush the batch first so state is current
            flushPlanetBatch(planetId);
            controller.repackQueue(planet.startTurn, laneId);
          }
          break;
        }

        case 'p': {
          // Flush batches so source planets reflect queued ships/soldiers before expansion checks
          flushAllBatches();
          const rawConfig = cmd[1] as V1CompactPlanetConfig | V2CompactPlanetConfig;
          const config = 't' in rawConfig
            ? expandPlanetConfigV1(rawConfig as V1CompactPlanetConfig)
            : expandPlanetConfigV2(rawConfig as V2CompactPlanetConfig);
          try {
            gameState = addPlanet(gameState, config);
          } catch {
            // Preserve legacy planets if balance changes shifted expansion timing or limits
            gameState = addPlanet(gameState, config, { force: true });
          }
          invalidateResearchCache();
          break;
        }

        case 'tr': {
          flushAllBatches();
          transferSeqCounter++;
          const transferId = `__tr${transferSeqCounter}`;
          transferSeqToId.set(transferSeqCounter, transferId);
          const shipId = TRANSPORT_SHIP_FROM_CODE[cmd[3] as number];
          if (!shipId) break;
          const transferInput: PlanetTransferInput = {
            sourcePlanetIndex: cmd[1] as number,
            destPlanetIndex: cmd[2] as number,
            shipId,
            shipCount: cmd[4] as number,
            departureTurn: cmd[5] as number,
            travelTicks: cmd[6] as number,
            cargo: {
              metal: cmd[7] as number,
              mineral: cmd[8] as number,
              food: cmd[9] as number,
              energy: cmd[10] as number,
              workers: cmd[11] as number,
              soldiers: cmd[12] as number,
              scientists: cmd[13] as number,
            },
          };
          try {
            gameState = addTransfer(gameState, transferInput, transferId).gameState;
          } catch {
            // Preserve legacy transfer chains even if balance changes shifted stocks/ships;
            // applyTransferLoad records live departure warnings on the affected turn.
            gameState = addTransfer(gameState, transferInput, transferId, { force: true }).gameState;
          }
          invalidateResearchCache();
          break;
        }

        case 'ct': {
          flushAllBatches();
          const transferId = transferSeqToId.get(cmd[1] as number);
          if (transferId) {
            gameState = removeTransfer(gameState, transferId);
            invalidateResearchCache();
          }
          break;
        }

        case 'ep': {
          const planetIdx = cmd[1] as number;
          const rawConfig = cmd[2] as V2CompactPlanetConfig;
          const planetId = Array.from(gameState.planets.keys())[planetIdx];
          if (planetId) {
            gameState = updatePlanetConfig(gameState, planetId, expandPlanetConfigV2(rawConfig));
          }
          break;
        }

        case 's': {
          const planetIdx = cmd[1] as number;
          const planetId = Array.from(gameState.planets.keys())[planetIdx];
          if (planetId) gameState = { ...gameState, currentPlanetId: planetId };
          break;
        }

        case 'qr': {
          seqCounter++;
          const deterministicId = `__s${seqCounter}`;
          seqToEntryId.set(seqCounter, deterministicId);
          const itemRef = cmd[1];
          const itemId = typeof itemRef === 'number'
            ? V2_ITEM_IDS[itemRef] ?? ''
            : itemRef as string;
          if (itemId) {
            try {
              gameState = queueGlobalResearch(gameState, itemId, deterministicId);
            } catch (err) {
              // Keep legacy research entries whose prerequisites changed (e.g. ql_5 -> planet_management)
              // so the Research lane highlights what needs fixing instead of dropping the chain.
              if ((err as Error).message === 'REQ_MISSING') {
                gameState = queueGlobalResearch(gameState, itemId, deterministicId, { force: true });
              } else {
                throw err;
              }
            }
            invalidateResearchCache();
          }
          break;
        }

        case 'qw': {
          seqCounter++;
          const deterministicId = `__s${seqCounter}`;
          seqToEntryId.set(seqCounter, deterministicId);
          const turns = cmd[1] as number;
          gameState = queueGlobalResearchWait(gameState, turns, deterministicId);
          invalidateResearchCache();
          break;
        }

        case 'x':
        case 'reset': {
          const planetIdx = cmd[1] as number;
          const planetId = getPlanetId(planetIdx);
          if (!planetId) break;
          // Flush batch before reset — resetQueue calls timeline.reset() which clears state
          flushPlanetBatch(planetId);
          const planet = gameState.planets.get(planetId);
          if (planet?.timeline) {
            const controller = new GameController(planet, planet.timeline);
            controller.resetQueue();
          }
          break;
        }

        case 'xa': {
          // Reset all — flush all open batches first since timelines will be rebuilt
          flushAllBatches();
          planetBatchOpen.clear();
          gameState = resetToHomeworld(gameState);
          invalidateResearchCache();
          break;
        }

        case 'dp': {
          const planetIdx = cmd[1] as number;
          const planetId = getPlanetId(planetIdx);
          if (planetId) {
            flushPlanetBatch(planetId); // flush before timeline is discarded with the planet
            planetBatchOpen.delete(planetId);
            try { gameState = removePlanet(gameState, planetId); } catch { /* skip invalid */ }
            invalidateResearchCache();
          }
          break;
        }

        default:
          console.warn(`[URL State] Unknown command type: ${type}`);
      }
    } catch (err) {
      console.error(`[URL State] Command ${i} (${type}) failed:`, err);
    }
  }

  // Flush any open per-planet batches so all timelines are fully simulated before return
  flushAllBatches();

  // Re-sync local research gates once all planets' scientists are simulated
  // (compact shares replay buildings and ships before colonists).
  gameState = syncLocalResearchGatesIfStale(gameState);

  return gameState;
}

// ---------------------------------------------------------------------------
// Helpers used by the app
// ---------------------------------------------------------------------------

export function extractPlanetConfigs(gameState: GameState): PlanetConfig[] {
  return Array.from(gameState.planets.values()).map(planet => {
    const initialState = planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
    return {
      name: planet.name,
      startTurn: planet.startTurn,
      abundance: {
        metal: initialState.abundance?.metal ?? 1,
        mineral: initialState.abundance?.mineral ?? 1,
        food: initialState.abundance?.food ?? 1,
        energy: initialState.abundance?.energy ?? 1,
        research_points: initialState.abundance?.research_points ?? 1,
      },
      space: {
        groundCap: initialState.space?.groundCap ?? 60,
        orbitalCap: initialState.space?.orbitalCap ?? 40,
      },
      starting: {
        workersTotal: initialState.population?.workersTotal ?? DEFAULT_STARTING_POP,
        structures: {
          metal_mine: initialState.completedCounts?.metal_mine ?? 0,
          mineral_extractor: initialState.completedCounts?.mineral_extractor ?? 0,
          farm: initialState.completedCounts?.farm ?? 0,
          solar_generator: initialState.completedCounts?.solar_generator ?? 0,
        },
      },
      expansion: planet.expansion,
    };
  });
}

export function getPlanetIndex(gameState: GameState, planetId: string): number {
  return Array.from(gameState.planets.keys()).indexOf(planetId);
}

export function estimateEncodedSize(
  planets: PlanetConfig[],
  commands: V2CommandType[]
): { json: number; encoded: number; chars: number } {
  const encoded = encodeGameState(planets, commands);
  const snapshot = { v: STATE_VERSION_V2, planets: planets.map(compactPlanetConfigV2), cmds: commands };
  return {
    json: JSON.stringify(snapshot).length,
    encoded: encoded.length,
    chars: encoded.length,
  };
}
