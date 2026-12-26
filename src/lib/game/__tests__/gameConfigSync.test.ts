import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import gameData from '../game_data.json';
import { loadGameData } from '../../sim/defs/adapter';
import {
  OFFICIAL_GAME_CONFIG_URL,
  SUNDAY_SYNC_CRON,
  mapBuildingSlug,
  mapUnitSlug,
  syncGameDataFromOfficialConfig,
  type FlorentGameData,
  type OfficialGameConfig,
} from '../gameConfigSync';

describe('official game-config Sunday sync', () => {
  it('hard-codes the official game-config URL and Sunday morning schedule in workflow & module', () => {
    expect(OFFICIAL_GAME_CONFIG_URL).toBe('https://beta.infiniteconflict.com/api/manual/game-config');
    expect(SUNDAY_SYNC_CRON).toBe('0 6 * * 0');

    const workflowPath = path.resolve(process.cwd(), '.github/workflows/sync-game-config.yml');
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    expect(workflow).toContain("cron: '0 6 * * 0'");
    expect(workflow).toContain('https://beta.infiniteconflict.com/api/manual/game-config');
    expect(workflow).toContain('npm run sync:game-config');
  });

  it('maps legacy slug exceptions consistently', () => {
    expect(mapBuildingSlug('ship-yard')).toBe('shipyard');
    expect(mapBuildingSlug('space-docks')).toBe('space_dock');
    expect(mapBuildingSlug('metal-mine')).toBe('metal_mine');
    expect(mapUnitSlug('carrier')).toBe('command_carrier');
    expect(mapUnitSlug('colonisation-ship')).toBe('colonization_ship');
    expect(mapUnitSlug('outpost-ship')).toBe('outpost_ship');
  });

  it('converts official buildings, units, training, and research into valid loadGameData output', () => {
    const sampleOfficial: OfficialGameConfig = {
      meta: {
        game: 'Infinite Conflict',
        game_version: '1.0.999',
        exported_at: '2026-12-27',
        format_version: 1,
      },
      starting: {
        ruler: {
          research_points: 100,
          planet_limit: 6,
          queue_limit: 4,
          spy_limit: 1,
          research: ['planet-limit-upgrade-1', 'planet-limit-upgrade-2', 'queue-length-upgrade-1', 'queue-length-upgrade-2'],
        },
      },
      buildings: [
        {
          id: 1,
          slug: 'outpost',
          name: 'Outpost',
          category: 'civic',
          buildable: false,
          build_turns: null,
          demolish_turns: null,
          max_per_planet: 1,
          replaced_by: null,
          cost: { metal: 30000, mineral: 20000 },
          reserved_while_building: {},
          production: { metal: 300, mineral: 200, food: 100, energy: 150 },
          upkeep: {},
          storage: { worker: 50000, soldier: 100000 },
          abundance_bonus: {},
          interest_bonus_percent: {},
          granted_on_completion: {},
          requires: { buildings: [], research: [] },
        },
        {
          id: 2,
          slug: 'metal-mine',
          name: 'Metal Mine',
          category: 'resource',
          buildable: true,
          build_turns: 4,
          demolish_turns: 2,
          max_per_planet: null,
          replaced_by: 'core-metal-mine',
          cost: { metal: 650, mineral: 2000, ground: 1 },
          reserved_while_building: { worker: 5000 },
          production: { metal: 320 },
          upkeep: { energy: 10 },
          storage: {},
          abundance_bonus: {},
          interest_bonus_percent: {},
          granted_on_completion: {},
          requires: { buildings: ['outpost'], research: [] },
        },
        {
          id: 3,
          slug: 'fusion-spire',
          name: 'Fusion Spire',
          category: 'resource',
          buildable: true,
          build_turns: 12,
          demolish_turns: 6,
          max_per_planet: 1,
          replaced_by: null,
          cost: { metal: 10000, mineral: 5000, orbit: 2 },
          reserved_while_building: { worker: 15000 },
          production: { energy: 1200 },
          upkeep: {},
          storage: {},
          abundance_bonus: { energy: 25 },
          interest_bonus_percent: {},
          granted_on_completion: {},
          requires: { buildings: ['outpost'], research: [] },
        },
      ],
      units: [
        {
          id: 1,
          slug: 'carrier',
          name: 'Command Carrier',
          build_turns: 24,
          drive: 2,
          can_colonise: false,
          can_invade: false,
          max_per_planet: null,
          max_per_fleet: null,
          max_per_ruler: null,
          cost: { metal: 500000, mineral: 300000 },
          reserved_while_building: { worker: 250000 },
          cargo: {},
          requires: { buildings: ['outpost'], research: [] },
        },
      ],
      training: [
        {
          id: 1,
          slug: 'soldier',
          name: 'Soldier',
          produces: 'soldier',
          turns: 4,
          cost_each: { metal: 12, mineral: 8, food: 20 },
          reserved_while_training_each: { worker: 10 },
          requires: { buildings: ['outpost'], research: [] },
        },
      ],
      research: [
        {
          id: 1,
          slug: 'planet-limit-upgrade-1',
          name: 'Planet Limit Upgrade 1',
          turns: 14,
          known_at_start: true,
          cost: { research: 100 },
          requires: { research: [] },
          grants: { planet_limit: 2 },
          unlocks: { buildings: [], units: [], spy_mission: null },
        },
        {
          id: 2,
          slug: 'planet-management-research',
          name: 'Planet Management',
          turns: 14,
          known_at_start: false,
          cost: { research: 100 },
          requires: { research: [] },
          grants: {},
          unlocks: { buildings: [], units: [], spy_mission: null },
        },
        {
          id: 3,
          slug: 'planet-limit-upgrade-3',
          name: 'Planet Limit Upgrade 3',
          turns: 20,
          known_at_start: false,
          cost: { research: 500 },
          requires: { research: ['planet-management-research'] },
          grants: { planet_limit: 2 },
          unlocks: { buildings: [], units: [], spy_mission: null },
        },
        {
          id: 4,
          slug: 'queue-length-upgrade-3',
          name: 'Queue Length Upgrade 3',
          turns: 12,
          known_at_start: false,
          cost: { research: 1000 },
          requires: { research: ['planet-management-research'] },
          grants: { queue_limit: 1 },
          unlocks: { buildings: [], units: [], spy_mission: null },
        },
      ],
    };

    const result = syncGameDataFromOfficialConfig(sampleOfficial, gameData as unknown as FlorentGameData);
    expect(result.summary.hasChanges).toBe(true);
    expect(result.summary.gameVersion).toBe('1.0.999');
    expect(result.summary.structuresChanged).toContain('metal_mine');
    expect(result.summary.newItemIds).toContain('fusion_spire');

    const defs = loadGameData(result.gameData as never);
    expect(defs.metal_mine.costsPerUnit.metal).toBe(650);
    expect(defs.metal_mine.effectsOnComplete.production_metal).toBe(320);
    expect(defs.fusion_spire.costsPerUnit.space_orbital).toBe(2);
    expect(defs.fusion_spire.effectsOnComplete.abundance_energy).toBe(0.25);
    expect(defs.command_carrier.costsPerUnit.metal).toBe(500000);
    expect(defs.pl_8.effectsOnComplete.planet_limit).toBe(8);
    expect(defs.ql_5.effectsOnComplete.queue_length).toBe(5);
    expect(defs.planet_limit_upgrade_1).toBeUndefined();
  });

  it('maps housing, granted space, growth bonuses, spy upgrades, unlocks, upkeep, and rejects invalid payloads', () => {
    expect(() =>
      syncGameDataFromOfficialConfig(null as unknown as OfficialGameConfig, gameData as unknown as FlorentGameData),
    ).toThrow(/Invalid official game-config payload/i);

    const official: OfficialGameConfig = {
      meta: {
        game: 'Infinite Conflict',
        game_version: '1.0.200',
        exported_at: '2026-12-27',
        format_version: 1,
      },
      starting: {
        ruler: { research_points: 100, planet_limit: 6, queue_limit: 4, spy_limit: 1, research: [] },
      },
      buildings: [
        {
          id: 1,
          slug: 'land-reclamation',
          name: 'Land Reclamation',
          category: 'civic',
          buildable: true,
          build_turns: 24,
          demolish_turns: null,
          max_per_planet: null,
          replaced_by: null,
          cost: {},
          reserved_while_building: { worker: 50000 },
          production: {},
          upkeep: { energy: 15 },
          storage: { worker: 25000 },
          abundance_bonus: {},
          interest_bonus_percent: { worker: 0.5 },
          granted_on_completion: { ground: 1, orbit: 2 },
          requires: { buildings: [], research: [] },
        },
        {
          id: 2,
          slug: 'launch-site',
          name: 'Launch Site',
          category: 'civic',
          buildable: true,
          build_turns: 8,
          demolish_turns: 4,
          max_per_planet: 1,
          replaced_by: null,
          cost: { metal: 15000, ground: 2 },
          reserved_while_building: { worker: 25000 },
          production: {},
          upkeep: { energy: 10 },
          storage: {},
          abundance_bonus: {},
          interest_bonus_percent: {},
          granted_on_completion: {},
          requires: { buildings: [], research: [] },
        },
      ],
      units: [
        {
          id: 1,
          slug: 'merchant',
          name: 'Merchant',
          build_turns: 10,
          drive: 1,
          can_colonise: false,
          can_invade: false,
          max_per_planet: 5,
          max_per_fleet: null,
          max_per_ruler: null,
          cost: { metal: 48000, mineral: 36000 },
          reserved_while_building: { worker: 50000 },
          cargo: { metal: 240000 },
          requires: { buildings: ['launch-site'], research: ['merchant-research'] },
        },
      ],
      training: [],
      research: [
        {
          id: 1,
          slug: 'spy-limit-upgrade-2',
          name: 'Spy Limit Upgrade 2',
          turns: 14,
          known_at_start: false,
          cost: { research: 500 },
          requires: { research: [] },
          grants: { spy_limit: 1 },
          unlocks: { buildings: ['launch-site'], units: ['merchant'], spy_mission: null },
        },
      ],
    };

    const first = syncGameDataFromOfficialConfig(official, gameData as unknown as FlorentGameData);
    const defs = loadGameData(first.gameData as never);
    expect(defs.land_reclamation.effectsOnComplete.space_ground_cap).toBe(1);
    expect(defs.land_reclamation.effectsOnComplete.space_orbital_cap).toBe(2);
    expect(defs.land_reclamation.effectsOnComplete.housing_worker_cap).toBe(25000);
    expect(defs.land_reclamation.upkeepPerUnit.energy).toBe(15);
    expect(defs.spy_limit_2.effectsOnComplete.unlocks_structure).toBe('launch_site');
    expect(defs.spy_limit_2.effectsOnComplete.unlocks_unit).toBe('merchant');
    expect(defs.merchant.prerequisites).toContain('spy_limit_2');
    // Preserves UNLOCK_CATEGORY on launch_site and special text on merchant
    const launchRaw = first.gameData.structures.find((s) => s.id === 'launch_site') as {
      operations: { effects: Array<{ type: string }> };
    };
    expect(launchRaw.operations.effects.some((e) => e.type === 'UNLOCK_CATEGORY')).toBe(true);
    const merchantRaw = first.gameData.units.find((u) => u.id === 'merchant') as {
      max_per_planet?: number;
      special?: string;
    };
    expect(merchantRaw.max_per_planet).toBe(5);
    expect(typeof merchantRaw.special).toBe('string');

    // Re-syncing identical data reports hasChanges === false
    const second = syncGameDataFromOfficialConfig(official, first.gameData);
    expect(second.summary.hasChanges).toBe(false);
    expect(second.summary.structuresChanged).toEqual([]);
    expect(second.summary.unitsChanged).toEqual([]);
    expect(second.summary.researchChanged).toEqual([]);
  });
});
