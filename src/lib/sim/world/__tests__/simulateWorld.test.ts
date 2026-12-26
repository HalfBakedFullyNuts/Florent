import { describe, expect, it } from 'vitest';
import { getDefs } from '../../engine/defsRegistry';
import '../../../game/gameState'; // ensures defsRegistry is bootstrapped
import { simulateWorld } from '../simulateWorld';
import { createEmptyTransportCargo } from '../../../constants/transport';
import type { BuildPlan } from '../../../plan/types';

function makeHomeworldPlan(overrides?: Partial<BuildPlan>): BuildPlan {
  return {
    schemaVersion: 5,
    planets: [
      {
        id: 'planet-1',
        config: {
          name: 'Homeworld',
          startTurn: 1,
          abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
          space: { groundCap: 64, orbitalCap: 40 },
        },
        lanes: { building: [], ship: [], colonist: [] },
      },
    ],
    research: [],
    flights: [],
    ...overrides,
  };
}

describe('simulateWorld unified empire simulation', () => {
  it('ticks global research natively using live scientists from all planets without two-pass hacks', () => {
    const defs = getDefs();
    const plan = makeHomeworldPlan({
      research: [{ kind: 'research', itemId: 'resource_collection' }],
    });
    // Queue a building gated by resource_collection -> core_metal_mine_research later, or check completion turn directly
    const world = simulateWorld(plan, defs, 40);
    // Homeworld starts with 100 RP and 250 scientists; resource_collection costs 100 RP & takes 14 turns (T1..T14)
    expect(world.researchCompletionTurns.get('resource_collection')).toBe(14);
    expect(world.researchStates.get(1)?.stock).toBe(100);
    expect(world.researchStates.get(15)?.completed).toContain('resource_collection');
    // Planet 1 sees completedResearch natively on T15 without minStartTurn mirroring
    expect(world.planetStates.get('planet-1')?.get(15)?.completedResearch).toContain('resource_collection');
  });

  it('deducts outpost ship on departure and delivers cargo on arrival inside one unified world loop', () => {
    const defs = getDefs();
    const plan: BuildPlan = {
      schemaVersion: 5,
      planets: [
        {
          id: 'planet-1',
          config: {
            name: 'Homeworld',
            startTurn: 1,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 64, orbitalCap: 40 },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
        {
          id: 'planet-2',
          config: {
            name: 'Alpha',
            startTurn: 6,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 60, orbitalCap: 40 },
            expansion: {
              method: 'outpost',
              sourcePlanetIndex: 0,
              departureTurn: 2,
              travelTicks: 4,
            },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
      ],
      research: [],
      flights: [
        {
          id: 'tr_1',
          sourcePlanetIndex: 0,
          destPlanetIndex: 1,
          shipId: 'freighter',
          shipCount: 1,
          departureTurn: 3,
          travelTicks: 4,
          cargo: { ...createEmptyTransportCargo(), metal: 10000 },
        },
      ],
    };

    const world = simulateWorld(plan, defs, 20);
    const p1 = world.planetStates.get('planet-1')!;
    const p2 = world.planetStates.get('planet-2')!;

    // Outpost ship leaves P1 at T2
    expect(p1.get(1)!.completedCounts.outpost_ship).toBe(1);
    expect(p1.get(2)!.completedCounts.outpost_ship).toBe(0);

    // Freighter + 10k metal leaves P1 at T3 and arrives on P2 at T7
    expect(p1.get(2)!.completedCounts.freighter).toBe(1);
    expect(p1.get(3)!.completedCounts.freighter).toBe(0);
    expect(p2.get(6)!.completedCounts.freighter ?? 0).toBe(0);
    expect(p2.get(7)!.completedCounts.freighter).toBe(1);
    expect(p2.get(7)!.stocks.metal).toBeGreaterThanOrEqual(10000);
  });

  it('lets a planet-local build unlock natively as soon as global research completes', () => {
    const defs = getDefs();
    const plan = makeHomeworldPlan({
      planets: [
        {
          id: 'planet-1',
          config: {
            name: 'Homeworld',
            startTurn: 1,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 64, orbitalCap: 40 },
          },
          lanes: {
            building: [
              { kind: 'item', itemId: 'colony', quantity: 1 },
              { kind: 'item', itemId: 'core_metal_mine', quantity: 1 },
            ],
            ship: [],
            colonist: [],
          },
        },
      ],
      research: [
        { kind: 'research', itemId: 'resource_collection' },
        { kind: 'research', itemId: 'core_metal_mine_research' },
      ],
    });

    const world = simulateWorld(plan, defs, 100);
    const researchDoneTurn = world.researchCompletionTurns.get('core_metal_mine_research');
    expect(researchDoneTurn).toBeDefined();

    // Before research completes, core_metal_mine cannot be built
    const beforeState = world.planetStates.get('planet-1')!.get(researchDoneTurn!)!;
    expect(beforeState.completedCounts.core_metal_mine ?? 0).toBe(0);

    // After research completes + build duration, core_metal_mine finishes automatically
    const afterState = world.planetStates.get('planet-1')!.get(Math.min(100, researchDoneTurn! + 20))!;
    expect(afterState.completedCounts.core_metal_mine).toBe(1);
  });
});
