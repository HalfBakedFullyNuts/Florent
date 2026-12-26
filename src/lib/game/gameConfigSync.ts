/**
 * Official Infinite Conflict game-config sync converter.
 * Hard-coded source: https://beta.infiniteconflict.com/api/manual/game-config
 * Scheduled weekly every Sunday morning via .github/workflows/sync-game-config.yml.
 */

import { ITEM_ID_TO_CODE } from '../plan/itemCodes';

export const OFFICIAL_GAME_CONFIG_URL = 'https://beta.infiniteconflict.com/api/manual/game-config';
export const SUNDAY_SYNC_CRON = '0 6 * * 0';

export interface OfficialBuilding {
  id: number;
  slug: string;
  name: string;
  category: string;
  buildable: boolean;
  build_turns: number | null;
  demolish_turns: number | null;
  max_per_planet: number | null;
  replaced_by: string | null;
  cost: Record<string, number>;
  reserved_while_building: Record<string, number>;
  production: Record<string, number>;
  upkeep: Record<string, number>;
  storage: Record<string, number>;
  abundance_bonus: Record<string, number>;
  interest_bonus_percent: Record<string, number>;
  granted_on_completion: Record<string, number>;
  requires: { buildings: string[]; research: string[] };
}

export interface OfficialUnit {
  id: number;
  slug: string;
  name: string;
  build_turns: number;
  drive: number;
  can_colonise: boolean;
  can_invade: boolean;
  max_per_planet: number | null;
  max_per_fleet: number | null;
  max_per_ruler: number | null;
  cost: Record<string, number>;
  reserved_while_building: Record<string, number>;
  cargo: Record<string, number>;
  requires: { buildings: string[]; research: string[] };
}

export interface OfficialTraining {
  id: number;
  slug: string;
  name: string;
  produces: string;
  turns: number;
  cost_each: Record<string, number>;
  reserved_while_training_each: Record<string, number>;
  requires: { buildings: string[]; research: string[] };
}

export interface OfficialResearch {
  id: number;
  slug: string;
  name: string;
  turns: number;
  known_at_start: boolean;
  cost: Record<string, number>;
  requires: { research: string[] };
  grants: Record<string, number>;
  unlocks: { buildings: string[]; units: string[]; spy_mission: string | null };
}

export interface OfficialGameConfig {
  meta: {
    game: string;
    game_version: string;
    exported_at: string;
    format_version: number;
  };
  starting: {
    ruler: {
      research_points: number;
      planet_limit: number;
      queue_limit: number;
      spy_limit: number;
      research: string[];
    };
  };
  buildings: OfficialBuilding[];
  units: OfficialUnit[];
  training: OfficialTraining[];
  research: OfficialResearch[];
}

export interface FlorentGameData {
  meta: Record<string, unknown>;
  resources: Array<{ id: string; name: string }>;
  units: Array<Record<string, unknown>>;
  structures: Array<Record<string, unknown>>;
  research: Array<Record<string, unknown>>;
}

export interface SyncDiffSummary {
  gameVersion: string;
  exportedAt: string;
  structuresChanged: string[];
  unitsChanged: string[];
  researchChanged: string[];
  newItemIds: string[];
  hasChanges: boolean;
}

export interface SyncResult {
  gameData: FlorentGameData;
  summary: SyncDiffSummary;
}

const BUILDING_SLUG_OVERRIDES: Record<string, string> = {
  'ship-yard': 'shipyard',
  'space-docks': 'space_dock',
};

const UNIT_SLUG_OVERRIDES: Record<string, string> = {
  carrier: 'command_carrier',
  'colonisation-ship': 'colonization_ship',
};

const RESEARCH_SLUG_OVERRIDES: Record<string, string> = {
  'resource-collection-research': 'resource_collection',
  'fleet-technology-research': 'fleet_technology',
  'planet-management-research': 'planet_management',
  'mass-production-research': 'mass_production',
  'land-enhancement-research': 'land_enhancement',
  'war-ship-design-research': 'war_ship_design',
  'warp-theory-research': 'warp_theory',
  'fast-expansion-research': 'fast_expansion',
};

const RESOURCE_ORDER = ['metal', 'mineral', 'food', 'energy'] as const;

export function mapBuildingSlug(slug: string): string {
  return BUILDING_SLUG_OVERRIDES[slug] ?? slug.replace(/-/g, '_');
}

export function mapUnitSlug(slug: string): string {
  return UNIT_SLUG_OVERRIDES[slug] ?? slug.replace(/-/g, '_');
}

function buildResearchMaps(official: OfficialGameConfig): {
  knownAtStart: Set<string>;
  slugToId: Map<string, string>;
  planetLimitValue: Map<string, number>;
  queueLengthValue: Map<string, number>;
} {
  const knownAtStart = new Set<string>(
    official.research.filter((r) => r.known_at_start).map((r) => r.slug),
  );
  const slugToId = new Map<string, string>();
  const planetLimitValue = new Map<string, number>();
  const queueLengthValue = new Map<string, number>();

  let runningPL = official.starting?.ruler?.planet_limit ?? 6;
  let runningQL = official.starting?.ruler?.queue_limit ?? 4;

  for (const r of official.research) {
    if (r.known_at_start) continue;
    if (r.slug.startsWith('planet-limit-upgrade-') && typeof r.grants?.planet_limit === 'number') {
      runningPL += r.grants.planet_limit;
      slugToId.set(r.slug, `pl_${runningPL}`);
      planetLimitValue.set(r.slug, runningPL);
    } else if (r.slug.startsWith('queue-length-upgrade-') && typeof r.grants?.queue_limit === 'number') {
      runningQL += r.grants.queue_limit;
      slugToId.set(r.slug, `ql_${runningQL}`);
      queueLengthValue.set(r.slug, runningQL);
    } else if (r.slug.startsWith('spy-limit-upgrade-')) {
      const num = r.slug.slice('spy-limit-upgrade-'.length);
      slugToId.set(r.slug, `spy_limit_${num}`);
    } else {
      slugToId.set(r.slug, RESEARCH_SLUG_OVERRIDES[r.slug] ?? r.slug.replace(/-/g, '_'));
    }
  }

  return { knownAtStart, slugToId, planetLimitValue, queueLengthValue };
}

function toResourceCostArray(costMap: Record<string, number>): Array<{ type: 'resource'; id: string; amount: number }> {
  const costs: Array<{ type: 'resource'; id: string; amount: number }> = [];
  for (const res of RESOURCE_ORDER) {
    const amount = costMap[res] ?? 0;
    if (amount > 0) costs.push({ type: 'resource', id: res, amount });
  }
  return costs;
}

function buildStructureEntry(
  b: OfficialBuilding,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const id = mapBuildingSlug(b.slug);
  const existingOps = (existing?.operations ?? {}) as {
    production?: Array<{ type: string; is_abundance_scaled?: boolean }>;
  };
  const existingScaleMap = new Map<string, boolean>(
    (existingOps.production ?? []).map((p) => [p.type, p.is_abundance_scaled ?? true]),
  );

  const spaceCost: Array<{ type: string; amount: number }> = [];
  if ((b.cost.ground ?? 0) > 0) spaceCost.push({ type: 'ground_space', amount: b.cost.ground });
  if ((b.cost.orbit ?? 0) > 0) spaceCost.push({ type: 'orbital_space', amount: b.cost.orbit });

  const production = RESOURCE_ORDER.filter((res) => (b.production[res] ?? 0) > 0).map((res) => ({
    type: res,
    base_amount: b.production[res],
    is_abundance_scaled: existingScaleMap.has(res) ? existingScaleMap.get(res) : true,
  }));

  const consumption = RESOURCE_ORDER.filter((res) => (b.upkeep[res] ?? 0) > 0).map((res) => ({
    type: 'resource',
    id: res,
    amount: b.upkeep[res],
  }));

  const effects: Array<Record<string, unknown>> = [];
  for (const [cat, amount] of Object.entries(b.storage ?? {})) {
    if (amount > 0) effects.push({ type: 'PROVIDE_HOUSING', category: cat, amount });
  }
  for (const [spaceKey, amount] of Object.entries(b.granted_on_completion ?? {})) {
    if (amount > 0) {
      effects.push({
        type: 'PROVIDE_SPACE',
        space_type: spaceKey === 'orbit' ? 'orbital' : 'ground',
        amount,
      });
    }
  }
  for (const [res, pct] of Object.entries(b.abundance_bonus ?? {})) {
    if (pct > 0) {
      effects.push({ type: 'MODIFY_ATTRIBUTE', attribute: `${res}_abundance`, value: pct / 100 });
    }
  }
  for (const [, pct] of Object.entries(b.interest_bonus_percent ?? {})) {
    if (pct > 0) {
      effects.push({ type: 'MODIFY_ATTRIBUTE', attribute: 'growth_bonus', value: pct / 100 });
    }
  }
  const existingEffects = ((existing?.operations as { effects?: Array<Record<string, unknown>> } | undefined)?.effects ?? []);
  for (const eff of existingEffects) {
    if (eff.type === 'UNLOCK_CATEGORY') effects.push(eff);
  }

  const out: Record<string, unknown> = {
    id,
    name: typeof existing?.name === 'string' ? existing.name : b.name,
    tier: typeof existing?.tier === 'number' ? existing.tier : 1,
    is_advanced: typeof existing?.is_advanced === 'boolean' ? existing.is_advanced : (b.requires.research.length > 0),
    build_time_turns: b.buildable ? (b.build_turns ?? 0) : 0,
    cost: b.buildable ? toResourceCostArray(b.cost) : [],
    build_requirements: {
      workers_occupied: b.buildable ? (b.reserved_while_building.worker ?? 0) : 0,
      space_cost: spaceCost,
    },
    requirements: (b.requires.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
    operations: { production, consumption, effects },
    max_per_planet: b.max_per_planet ?? null,
  };
  if (typeof existing?.description === 'string') out.description = existing.description;
  return out;
}

function buildShipUnitEntry(
  u: OfficialUnit,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const id = mapUnitSlug(u.slug);
  const out: Record<string, unknown> = {
    id,
    name: typeof existing?.name === 'string' ? existing.name : u.name,
    category: 'ship',
    subcategory: typeof existing?.subcategory === 'string'
      ? existing.subcategory
      : (Object.keys(u.cargo ?? {}).length > 0 || u.can_colonise ? 'utility' : 'military'),
    tier: typeof existing?.tier === 'number' ? existing.tier : (u.requires.research.length > 0 ? 3 : 2),
    build_time_turns: u.build_turns,
    cost: toResourceCostArray(u.cost),
    build_requirements: {
      workers_occupied: u.reserved_while_building.worker ?? 0,
    },
    consumption: [],
    requirements: (u.requires.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
  };
  if (u.max_per_planet != null) out.max_per_planet = u.max_per_planet;
  if (typeof existing?.special === 'string') out.special = existing.special;
  return out;
}

function buildTrainingUnitEntry(
  t: OfficialTraining,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const id = t.produces || t.slug.replace(/-/g, '_');
  const existingCost = Array.isArray(existing?.cost) ? existing.cost : [];
  const workerUnitCost = existingCost.find(
    (c: Record<string, unknown>) => c?.type === 'unit' && c?.id === 'worker',
  ) ?? { type: 'unit', id: 'worker', amount: 1, is_consumed: id === 'soldier' };

  return {
    id,
    name: t.name,
    category: 'colonist',
    tier: typeof existing?.tier === 'number' ? existing.tier : (id === 'soldier' ? 2 : 1),
    build_time_turns: t.turns,
    cost: [...toResourceCostArray(t.cost_each), workerUnitCost],
    build_requirements: {
      workers_occupied: t.reserved_while_training_each.worker ?? 0,
    },
    consumption: Array.isArray(existing?.consumption)
      ? existing.consumption
      : [{ type: 'housing', category: id, amount: 1 }],
    requirements: (t.requires.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
  };
}

function buildResearchEntries(
  official: OfficialGameConfig,
  existingList: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const existingById = new Map<string, Record<string, unknown>>(
    existingList.map((r) => [String(r.id), r]),
  );
  const { knownAtStart, slugToId, planetLimitValue, queueLengthValue } = buildResearchMaps(official);

  // Reverse map: researchId -> child research IDs that require it
  const unlocksResearchById = new Map<string, string[]>();
  for (const r of official.research) {
    if (r.known_at_start) continue;
    const childId = slugToId.get(r.slug)!;
    for (const parentSlug of r.requires.research ?? []) {
      if (knownAtStart.has(parentSlug)) continue;
      const parentId = slugToId.get(parentSlug);
      if (!parentId) continue;
      const bucket = unlocksResearchById.get(parentId) ?? [];
      bucket.push(childId);
      unlocksResearchById.set(parentId, bucket);
    }
  }

  const ordered: Array<Record<string, unknown>> = [];
  const byId = new Map<string, Record<string, unknown>>();

  for (const r of official.research) {
    if (r.known_at_start) continue;
    const id = slugToId.get(r.slug)!;
    const existing = existingById.get(id);
    const reqIds = (r.requires.research ?? [])
      .filter((s) => !knownAtStart.has(s))
      .map((s) => slugToId.get(s) ?? s.replace(/-/g, '_'));

    const operations: Array<Record<string, unknown>> = [];
    const plVal = planetLimitValue.get(r.slug);
    if (plVal !== undefined) {
      operations.push({ type: 'on_complete', effect: 'set_planet_limit', value: plVal });
    }
    const qlVal = queueLengthValue.get(r.slug);
    if (qlVal !== undefined) {
      operations.push({ type: 'on_complete', effect: 'set_queue_length', value: qlVal });
    }
    const childResearch = unlocksResearchById.get(id);
    if (childResearch && childResearch.length > 0 && plVal === undefined && qlVal === undefined) {
      operations.push({ type: 'on_complete', effect: 'unlock_research', items: childResearch });
    }
    for (const bSlug of r.unlocks?.buildings ?? []) {
      operations.push({ type: 'on_complete', effect: 'unlock_structure', item: mapBuildingSlug(bSlug) });
    }
    for (const uSlug of r.unlocks?.units ?? []) {
      operations.push({ type: 'on_complete', effect: 'unlock_unit', item: mapUnitSlug(uSlug) });
    }

    const entry: Record<string, unknown> = {
      id,
      name: typeof existing?.name === 'string' ? existing.name : r.name,
      category: 'research',
      tier: typeof existing?.tier === 'number' ? existing.tier : (reqIds.length === 0 ? 1 : 2),
      build_time_turns: r.turns,
      cost: [{ type: 'resource', id: 'research_points', amount: r.cost.research ?? 0 }],
      build_requirements: { workers_occupied: 0 },
      consumption: [],
      requirements: reqIds,
      operations,
    };
    byId.set(id, entry);
  }

  // Keep existing research ordering for minimal clean diffs, then append any brand-new research
  for (const prev of existingList) {
    const id = String(prev.id);
    const entry = byId.get(id);
    if (entry) {
      ordered.push(entry);
      byId.delete(id);
    }
  }
  for (const entry of byId.values()) {
    ordered.push(entry);
  }
  return ordered;
}

function diffIdList(
  prevList: Array<Record<string, unknown>>,
  nextList: Array<Record<string, unknown>>,
): string[] {
  const prevById = new Map(prevList.map((item) => [String(item.id), JSON.stringify(item)]));
  const nextById = new Map(nextList.map((item) => [String(item.id), JSON.stringify(item)]));
  const changed: string[] = [];

  for (const [id, json] of nextById) {
    if (prevById.get(id) !== json) changed.push(id);
  }
  for (const id of prevById.keys()) {
    if (!nextById.has(id)) changed.push(`-${id}`);
  }
  return changed;
}

export function syncGameDataFromOfficialConfig(
  official: OfficialGameConfig,
  existing: FlorentGameData,
): SyncResult {
  if (!official || !Array.isArray(official.buildings) || !Array.isArray(official.units) || !Array.isArray(official.research)) {
    throw new Error('Invalid official game-config payload: missing buildings, units, or research arrays.');
  }

  const existingStructuresById = new Map(existing.structures.map((s) => [String(s.id), s]));
  const nextStructuresById = new Map<string, Record<string, unknown>>();
  for (const b of official.buildings) {
    const id = mapBuildingSlug(b.slug);
    nextStructuresById.set(id, buildStructureEntry(b, existingStructuresById.get(id)));
  }
  const structures: Array<Record<string, unknown>> = [];
  for (const prev of existing.structures) {
    const id = String(prev.id);
    const next = nextStructuresById.get(id);
    if (next) {
      structures.push(next);
      nextStructuresById.delete(id);
    }
  }
  for (const next of nextStructuresById.values()) structures.push(next);

  const existingUnitsById = new Map(existing.units.map((u) => [String(u.id), u]));
  const nextUnitsById = new Map<string, Record<string, unknown>>();
  const existingWorker = existingUnitsById.get('worker');
  if (existingWorker) nextUnitsById.set('worker', existingWorker);
  for (const t of official.training ?? []) {
    const id = t.produces || t.slug.replace(/-/g, '_');
    nextUnitsById.set(id, buildTrainingUnitEntry(t, existingUnitsById.get(id)));
  }
  for (const u of official.units) {
    const id = mapUnitSlug(u.slug);
    nextUnitsById.set(id, buildShipUnitEntry(u, existingUnitsById.get(id)));
  }
  const units: Array<Record<string, unknown>> = [];
  for (const prev of existing.units) {
    const id = String(prev.id);
    const next = nextUnitsById.get(id);
    if (next) {
      units.push(next);
      nextUnitsById.delete(id);
    }
  }
  for (const next of nextUnitsById.values()) units.push(next);

  const research = buildResearchEntries(official, existing.research ?? []);

  const structuresChanged = diffIdList(existing.structures, structures);
  const unitsChanged = diffIdList(existing.units, units);
  const researchChanged = diffIdList(existing.research ?? [], research);

  const allIds = [
    ...structures.map((s) => String(s.id)),
    ...units.map((u) => String(u.id)),
    ...research.map((r) => String(r.id)),
  ];
  const newItemIds = allIds.filter((id) => ITEM_ID_TO_CODE[id] === undefined);

  const hasDataChanges =
    structuresChanged.length > 0 || unitsChanged.length > 0 || researchChanged.length > 0;
  const versionChanged = existing.meta?.game_version !== official.meta?.game_version;
  const hasChanges = hasDataChanges || versionChanged;

  const meta: Record<string, unknown> = {
    ...existing.meta,
    source_url: OFFICIAL_GAME_CONFIG_URL,
    sync_schedule: SUNDAY_SYNC_CRON,
    game_version: official.meta?.game_version ?? existing.meta?.game_version,
    updated_at: hasChanges
      ? `${official.meta?.exported_at ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`
      : existing.meta?.updated_at,
  };

  return {
    gameData: {
      meta,
      resources: existing.resources,
      units,
      structures,
      research,
    },
    summary: {
      gameVersion: String(official.meta?.game_version ?? 'unknown'),
      exportedAt: String(official.meta?.exported_at ?? 'unknown'),
      structuresChanged,
      unitsChanged,
      researchChanged,
      newItemIds,
      hasChanges,
    },
  };
}
