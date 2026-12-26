#!/usr/bin/env node
/**
 * Syncs src/lib/game/game_data.json (and appends any new IDs to src/lib/plan/itemCodes.ts)
 * from the official Infinite Conflict game-config API:
 *   https://beta.infiniteconflict.com/api/manual/game-config
 *
 * Usage:
 *   node scripts/sync-game-config.mjs            # Fetch live & update files
 *   node scripts/sync-game-config.mjs --check    # Exit 1 if local files are out of sync
 *   node scripts/sync-game-config.mjs --input path/to/config.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OFFICIAL_GAME_CONFIG_URL = 'https://beta.infiniteconflict.com/api/manual/game-config';
export const SUNDAY_SYNC_CRON = '0 6 * * 0';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const GAME_DATA_PATH = path.join(ROOT_DIR, 'src/lib/game/game_data.json');
const ITEM_CODES_PATH = path.join(ROOT_DIR, 'src/lib/plan/itemCodes.ts');

const BUILDING_SLUG_OVERRIDES = {
  'ship-yard': 'shipyard',
  'space-docks': 'space_dock',
};

const UNIT_SLUG_OVERRIDES = {
  carrier: 'command_carrier',
  'colonisation-ship': 'colonization_ship',
};

const RESEARCH_SLUG_OVERRIDES = {
  'resource-collection-research': 'resource_collection',
  'fleet-technology-research': 'fleet_technology',
  'planet-management-research': 'planet_management',
  'mass-production-research': 'mass_production',
  'land-enhancement-research': 'land_enhancement',
  'war-ship-design-research': 'war_ship_design',
  'warp-theory-research': 'warp_theory',
  'fast-expansion-research': 'fast_expansion',
};

const RESOURCE_ORDER = ['metal', 'mineral', 'food', 'energy'];

function mapBuildingSlug(slug) {
  return BUILDING_SLUG_OVERRIDES[slug] ?? slug.replace(/-/g, '_');
}

function mapUnitSlug(slug) {
  return UNIT_SLUG_OVERRIDES[slug] ?? slug.replace(/-/g, '_');
}

function toResourceCostArray(costMap) {
  const costs = [];
  for (const res of RESOURCE_ORDER) {
    const amount = costMap?.[res] ?? 0;
    if (amount > 0) costs.push({ type: 'resource', id: res, amount });
  }
  return costs;
}

function buildResearchMaps(official) {
  const knownAtStart = new Set(
    official.research.filter((r) => r.known_at_start).map((r) => r.slug),
  );
  const slugToId = new Map();
  const planetLimitValue = new Map();
  const queueLengthValue = new Map();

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
      slugToId.set(r.slug, `spy_limit_${r.slug.slice('spy-limit-upgrade-'.length)}`);
    } else {
      slugToId.set(r.slug, RESEARCH_SLUG_OVERRIDES[r.slug] ?? r.slug.replace(/-/g, '_'));
    }
  }

  return { knownAtStart, slugToId, planetLimitValue, queueLengthValue };
}

function buildStructureEntry(b, existing) {
  const id = mapBuildingSlug(b.slug);
  const existingScaleMap = new Map(
    (existing?.operations?.production ?? []).map((p) => [p.type, p.is_abundance_scaled ?? true]),
  );

  const spaceCost = [];
  if ((b.cost?.ground ?? 0) > 0) spaceCost.push({ type: 'ground_space', amount: b.cost.ground });
  if ((b.cost?.orbit ?? 0) > 0) spaceCost.push({ type: 'orbital_space', amount: b.cost.orbit });

  const production = RESOURCE_ORDER.filter((res) => (b.production?.[res] ?? 0) > 0).map((res) => ({
    type: res,
    base_amount: b.production[res],
    is_abundance_scaled: existingScaleMap.has(res) ? existingScaleMap.get(res) : true,
  }));

  const consumption = RESOURCE_ORDER.filter((res) => (b.upkeep?.[res] ?? 0) > 0).map((res) => ({
    type: 'resource',
    id: res,
    amount: b.upkeep[res],
  }));

  const effects = [];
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
  for (const eff of existing?.operations?.effects ?? []) {
    if (eff.type === 'UNLOCK_CATEGORY') effects.push(eff);
  }

  const out = {
    id,
    name: typeof existing?.name === 'string' ? existing.name : b.name,
    tier: typeof existing?.tier === 'number' ? existing.tier : 1,
    is_advanced: typeof existing?.is_advanced === 'boolean' ? existing.is_advanced : ((b.requires?.research?.length ?? 0) > 0),
    build_time_turns: b.buildable ? (b.build_turns ?? 0) : 0,
    cost: b.buildable ? toResourceCostArray(b.cost) : [],
    build_requirements: {
      workers_occupied: b.buildable ? (b.reserved_while_building?.worker ?? 0) : 0,
      space_cost: spaceCost,
    },
    requirements: (b.requires?.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
    operations: { production, consumption, effects },
    max_per_planet: b.max_per_planet ?? null,
  };
  if (typeof existing?.description === 'string') out.description = existing.description;
  return out;
}

function buildShipUnitEntry(u, existing) {
  const id = mapUnitSlug(u.slug);
  const out = {
    id,
    name: typeof existing?.name === 'string' ? existing.name : u.name,
    category: 'ship',
    subcategory: typeof existing?.subcategory === 'string'
      ? existing.subcategory
      : (Object.keys(u.cargo ?? {}).length > 0 || u.can_colonise ? 'utility' : 'military'),
    tier: typeof existing?.tier === 'number' ? existing.tier : ((u.requires?.research?.length ?? 0) > 0 ? 3 : 2),
    build_time_turns: u.build_turns,
    cost: toResourceCostArray(u.cost),
    build_requirements: {
      workers_occupied: u.reserved_while_building?.worker ?? 0,
    },
    consumption: [],
    requirements: (u.requires?.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
  };
  if (u.max_per_planet != null) out.max_per_planet = u.max_per_planet;
  if (typeof existing?.special === 'string') out.special = existing.special;
  return out;
}

function buildTrainingUnitEntry(t, existing) {
  const id = t.produces || t.slug.replace(/-/g, '_');
  const existingCost = Array.isArray(existing?.cost) ? existing.cost : [];
  const workerUnitCost = existingCost.find((c) => c?.type === 'unit' && c?.id === 'worker')
    ?? { type: 'unit', id: 'worker', amount: 1, is_consumed: id === 'soldier' };

  return {
    id,
    name: t.name,
    category: 'colonist',
    tier: typeof existing?.tier === 'number' ? existing.tier : (id === 'soldier' ? 2 : 1),
    build_time_turns: t.turns,
    cost: [...toResourceCostArray(t.cost_each), workerUnitCost],
    build_requirements: {
      workers_occupied: t.reserved_while_training_each?.worker ?? 0,
    },
    consumption: Array.isArray(existing?.consumption)
      ? existing.consumption
      : [{ type: 'housing', category: id, amount: 1 }],
    requirements: (t.requires?.buildings ?? []).map((reqSlug) => ({
      type: 'structure',
      id: mapBuildingSlug(reqSlug),
    })),
  };
}

function buildResearchEntries(official, existingList) {
  const existingById = new Map(existingList.map((r) => [String(r.id), r]));
  const { knownAtStart, slugToId, planetLimitValue, queueLengthValue } = buildResearchMaps(official);

  const unlocksResearchById = new Map();
  for (const r of official.research) {
    if (r.known_at_start) continue;
    const childId = slugToId.get(r.slug);
    for (const parentSlug of r.requires?.research ?? []) {
      if (knownAtStart.has(parentSlug)) continue;
      const parentId = slugToId.get(parentSlug);
      if (!parentId) continue;
      const bucket = unlocksResearchById.get(parentId) ?? [];
      bucket.push(childId);
      unlocksResearchById.set(parentId, bucket);
    }
  }

  const byId = new Map();
  for (const r of official.research) {
    if (r.known_at_start) continue;
    const id = slugToId.get(r.slug);
    const existing = existingById.get(id);
    const reqIds = (r.requires?.research ?? [])
      .filter((s) => !knownAtStart.has(s))
      .map((s) => slugToId.get(s) ?? s.replace(/-/g, '_'));

    const operations = [];
    const plVal = planetLimitValue.get(r.slug);
    if (plVal !== undefined) operations.push({ type: 'on_complete', effect: 'set_planet_limit', value: plVal });
    const qlVal = queueLengthValue.get(r.slug);
    if (qlVal !== undefined) operations.push({ type: 'on_complete', effect: 'set_queue_length', value: qlVal });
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

    byId.set(id, {
      id,
      name: typeof existing?.name === 'string' ? existing.name : r.name,
      category: 'research',
      tier: typeof existing?.tier === 'number' ? existing.tier : (reqIds.length === 0 ? 1 : 2),
      build_time_turns: r.turns,
      cost: [{ type: 'resource', id: 'research_points', amount: r.cost?.research ?? 0 }],
      build_requirements: { workers_occupied: 0 },
      consumption: [],
      requirements: reqIds,
      operations,
    });
  }

  const ordered = [];
  for (const prev of existingList) {
    const id = String(prev.id);
    const entry = byId.get(id);
    if (entry) {
      ordered.push(entry);
      byId.delete(id);
    }
  }
  for (const entry of byId.values()) ordered.push(entry);
  return ordered;
}

function diffIds(prevList, nextList) {
  const prevById = new Map(prevList.map((item) => [String(item.id), JSON.stringify(item)]));
  const nextById = new Map(nextList.map((item) => [String(item.id), JSON.stringify(item)]));
  const changed = [];
  for (const [id, json] of nextById) {
    if (prevById.get(id) !== json) changed.push(id);
  }
  for (const id of prevById.keys()) {
    if (!nextById.has(id)) changed.push(`-${id}`);
  }
  return changed;
}

function parseItemCodeTable(tsSource) {
  const matches = [...tsSource.matchAll(/'([a-z0-9_]+)',\s*\/\/\s*(\d+)/g)];
  return matches.map((m) => m[1]);
}

function appendNewItemCodes(tsSource, newIds) {
  if (newIds.length === 0) return tsSource;
  const existing = parseItemCodeTable(tsSource);
  let nextIdx = existing.length;
  const lines = newIds.map((id) => {
    const padded = `'${id}',`.padEnd(34, ' ');
    return `  ${padded} // ${nextIdx++}`;
  });
  return tsSource.replace(/\n\];\n/, `\n${lines.join('\n')}\n];\n`);
}

async function loadOfficialConfig(inputPath) {
  if (inputPath) {
    return JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  }
  const res = await fetch(OFFICIAL_GAME_CONFIG_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${OFFICIAL_GAME_CONFIG_URL}: HTTP ${res.status}`);
  }
  return res.json();
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const inputFlagIdx = args.indexOf('--input');
  const inputPath = inputFlagIdx >= 0 ? args[inputFlagIdx + 1] : null;

  const official = await loadOfficialConfig(inputPath);
  const existingRaw = fs.readFileSync(GAME_DATA_PATH, 'utf8');
  const existing = JSON.parse(existingRaw);

  const existingStructuresById = new Map(existing.structures.map((s) => [String(s.id), s]));
  const nextStructuresById = new Map();
  for (const b of official.buildings) {
    const id = mapBuildingSlug(b.slug);
    nextStructuresById.set(id, buildStructureEntry(b, existingStructuresById.get(id)));
  }
  const structures = [];
  for (const prev of existing.structures) {
    const next = nextStructuresById.get(String(prev.id));
    if (next) {
      structures.push(next);
      nextStructuresById.delete(String(prev.id));
    }
  }
  for (const next of nextStructuresById.values()) structures.push(next);

  const existingUnitsById = new Map(existing.units.map((u) => [String(u.id), u]));
  const nextUnitsById = new Map();
  if (existingUnitsById.has('worker')) nextUnitsById.set('worker', existingUnitsById.get('worker'));
  for (const t of official.training ?? []) {
    const id = t.produces || t.slug.replace(/-/g, '_');
    nextUnitsById.set(id, buildTrainingUnitEntry(t, existingUnitsById.get(id)));
  }
  for (const u of official.units) {
    const id = mapUnitSlug(u.slug);
    nextUnitsById.set(id, buildShipUnitEntry(u, existingUnitsById.get(id)));
  }
  const units = [];
  for (const prev of existing.units) {
    const next = nextUnitsById.get(String(prev.id));
    if (next) {
      units.push(next);
      nextUnitsById.delete(String(prev.id));
    }
  }
  for (const next of nextUnitsById.values()) units.push(next);

  const research = buildResearchEntries(official, existing.research ?? []);
  const structuresChanged = diffIds(existing.structures, structures);
  const unitsChanged = diffIds(existing.units, units);
  const researchChanged = diffIds(existing.research ?? [], research);

  const hasDataChanges =
    structuresChanged.length > 0 || unitsChanged.length > 0 || researchChanged.length > 0;
  const versionChanged = existing.meta?.game_version !== official.meta?.game_version;
  const hasChanges = hasDataChanges || versionChanged;

  const nextGameData = {
    meta: {
      ...existing.meta,
      source_url: OFFICIAL_GAME_CONFIG_URL,
      sync_schedule: SUNDAY_SYNC_CRON,
      game_version: official.meta?.game_version ?? existing.meta?.game_version,
      updated_at: hasChanges
        ? `${official.meta?.exported_at ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`
        : existing.meta?.updated_at,
    },
    resources: existing.resources,
    units,
    structures,
    research,
  };

  const itemCodesRaw = fs.readFileSync(ITEM_CODES_PATH, 'utf8');
  const knownCodes = new Set(parseItemCodeTable(itemCodesRaw));
  const allIds = [...structures, ...units, ...research].map((x) => String(x.id));
  const newItemIds = allIds.filter((id) => !knownCodes.has(id));
  const nextItemCodesRaw = appendNewItemCodes(itemCodesRaw, newItemIds);

  const nextGameDataRaw = `${JSON.stringify(nextGameData, null, 2)}\n`;
  const gameDataDiffers = existingRaw.replace(/\r\n/g, '\n') !== nextGameDataRaw;
  const itemCodesDiffers = itemCodesRaw !== nextItemCodesRaw;

  console.log(`[sync-game-config] Official game version: ${official.meta?.game_version ?? 'unknown'} (${official.meta?.exported_at ?? 'unknown'})`);
  console.log(`[sync-game-config] Changed structures: ${structuresChanged.length}${structuresChanged.length ? ` (${structuresChanged.join(', ')})` : ''}`);
  console.log(`[sync-game-config] Changed units: ${unitsChanged.length}${unitsChanged.length ? ` (${unitsChanged.join(', ')})` : ''}`);
  console.log(`[sync-game-config] Changed research: ${researchChanged.length}${researchChanged.length ? ` (${researchChanged.join(', ')})` : ''}`);
  if (newItemIds.length > 0) {
    console.log(`[sync-game-config] New item codes appended: ${newItemIds.join(', ')}`);
  }

  if (checkOnly) {
    if (gameDataDiffers || itemCodesDiffers) {
      console.error('[sync-game-config] Local game_data.json / itemCodes.ts is out of sync with official game-config.');
      process.exit(1);
    }
    console.log('[sync-game-config] Up to date.');
    return;
  }

  if (gameDataDiffers) {
    fs.writeFileSync(GAME_DATA_PATH, nextGameDataRaw, 'utf8');
    console.log(`[sync-game-config] Updated ${path.relative(ROOT_DIR, GAME_DATA_PATH)}`);
  }
  if (itemCodesDiffers) {
    fs.writeFileSync(ITEM_CODES_PATH, nextItemCodesRaw, 'utf8');
    console.log(`[sync-game-config] Updated ${path.relative(ROOT_DIR, ITEM_CODES_PATH)}`);
  }
  if (!gameDataDiffers && !itemCodesDiffers) {
    console.log('[sync-game-config] Already up to date — no files changed.');
  }
}

main().catch((err) => {
  console.error('[sync-game-config] Error:', err);
  process.exit(1);
});
