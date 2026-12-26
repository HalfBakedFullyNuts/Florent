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

  it('deducts RP on research activation, honours manual research waits, and updates planet/queue limits', () => {
    const defs = getDefs();
    const plan = makeHomeworldPlan({
      research: [
        { kind: 'wait', turns: 2 },
        { kind: 'research', itemId: 'planet_management' },
        { kind: 'research', itemId: 'pl_8' },
        { kind: 'research', itemId: 'ql_5' },
      ],
    });

    const world = simulateWorld(plan, defs, 60);
    // T1..T2 is manual wait (RP accrues from 100 -> 350 -> 600 without spending)
    expect(world.researchStates.get(1)!.stock).toBe(100);
    expect(world.researchStates.get(2)!.stock).toBe(350);
    expect(world.researchStates.get(3)!.stock).toBe(600);
    // On T3 planet_management activates (costs 100 RP -> 500 + 250 = 750 at T4) and finishes on T16
    expect(world.researchStates.get(4)!.stock).toBe(750);
    expect(world.researchCompletionTurns.get('planet_management')).toBe(16);

    const pl8Turn = world.researchCompletionTurns.get('pl_8')!;
    const ql5Turn = world.researchCompletionTurns.get('ql_5')!;
    expect(pl8Turn).toBeGreaterThan(16);
    expect(ql5Turn).toBeGreaterThan(pl8Turn);
    expect(world.researchStates.get(pl8Turn + 1)!.planetLimit).toBe(8);
    expect(world.planetStates.get('planet-1')!.get(pl8Turn + 1)!.planetLimit).toBe(8);
    expect(world.researchStates.get(ql5Turn + 1)!.queueLength).toBe(5);
  });

  it('simulates invasion departures (deducting soldiers, keeping ship, starting target at 0 workers), colony starter structures, and does not tick colonies before startTurn', () => {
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
          lanes: {
            building: [
              { kind: 'wait', turns: 2 },
              { kind: 'demolish', targetId: 'farm' },
            ],
            ship: [],
            colonist: [],
          },
        },
        {
          id: 'planet-2',
          config: {
            name: 'Invaded Outpost',
            startTurn: 6,
            abundance: { metal: 1.5, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 70, orbitalCap: 40 },
            starting: {
              workersTotal: 15000,
              structures: { metal_mine: 2, mineral_extractor: 1, farm: 0, solar_generator: 1 },
            },
            expansion: {
              method: 'invasion',
              sourcePlanetIndex: 0,
              departureTurn: 3,
              travelTicks: 3,
              soldierCost: 400,
            },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
      ],
      research: [],
      flights: [],
    };

    const world = simulateWorld(plan, defs, 15);
    const p1 = world.planetStates.get('planet-1')!;
    const p2 = world.planetStates.get('planet-2')!;

    // Colony does not exist before T6 and starts with exact starter stocks, 0 workers (invasion), and starter mines
    expect(p2.get(5)).toBeUndefined();
    const p2Start = p2.get(6)!;
    expect(p2Start.population.workersTotal).toBe(0);
    expect(p2Start.completedCounts.outpost).toBe(1);
    expect(p2Start.completedCounts.metal_mine).toBe(2);
    expect(p2Start.completedCounts.mineral_extractor).toBe(1);
    expect(p2Start.completedCounts.farm).toBeUndefined();
    // Exact starter package (6,000 metal) proves zero production turns ran before T6
    expect(p2Start.stocks.metal).toBe(6000);

    // Homeworld keeps invasion_ship and deducts 400 soldiers at T3 (1000 -> 600)
    expect(p1.get(2)!.population.soldiers).toBe(1000);
    expect(p1.get(3)!.population.soldiers).toBe(600);
    expect(p1.get(3)!.completedCounts.invasion_ship).toBe(1);

    // Manual 2T wait delays farm demolition; farm still stands at T3 and is demolished by T6
    expect(p1.get(3)!.completedCounts.farm).toBe(1);
    expect(p1.get(6)!.completedCounts.farm ?? 0).toBe(0);
  });

  it('transfers all cargo types, clamps unloaded population to housing cap, and records departure warnings when short', () => {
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
            name: 'Colony',
            startTurn: 2,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 60, orbitalCap: 40 },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
      ],
      research: [],
      flights: [
        {
          id: 'tr_full',
          sourcePlanetIndex: 0,
          destPlanetIndex: 1,
          shipId: 'freighter',
          shipCount: 1,
          departureTurn: 2,
          travelTicks: 2,
          cargo: {
            metal: 5000,
            mineral: 4000,
            food: 500,
            energy: 2000,
            workers: 10000,
            soldiers: 300,
            scientists: 50,
          },
        },
        {
          id: 'tr_short',
          sourcePlanetIndex: 0,
          destPlanetIndex: 1,
          shipId: 'freighter',
          shipCount: 2,
          departureTurn: 3,
          travelTicks: 2,
          cargo: {
            ...createEmptyTransportCargo(),
            metal: 999999,
            workers: 999999,
            soldiers: 999999,
            scientists: 999999,
          },
        },
      ],
    };

    const world = simulateWorld(plan, defs, 10);
    const p1 = world.planetStates.get('planet-1')!;
    const p2 = world.planetStates.get('planet-2')!;

    // T2 departure deducts all resources and colonists from P1 with no warning
    expect(p1.get(2)!.transferWarnings).toBeUndefined();
    expect(p1.get(2)!.population.soldiers).toBe(700);
    expect(p1.get(2)!.population.scientists).toBe(200);

    // T4 arrival adds resources and clamps colonists to Colony housing caps (Outpost has 0 scientist cap!)
    const p2Arr = p2.get(4)!;
    expect(p2Arr.stocks.metal).toBeGreaterThanOrEqual(5000);
    expect(p2Arr.stocks.mineral).toBeGreaterThanOrEqual(4000);
    expect(p2Arr.stocks.food).toBeGreaterThanOrEqual(500);
    expect(p2Arr.stocks.energy).toBeGreaterThanOrEqual(2000);
    expect(p2Arr.population.soldiers).toBe(300);
    expect(p2Arr.population.scientists).toBe(0); // clamped to 0 scientist housing cap on Outpost

    // T3 short departure records warnings for ships, metal, workers, soldiers, and scientists
    const warn = p1.get(3)!.transferWarnings?.tr_short;
    expect(warn).toBeDefined();
    expect(warn).toContain('freighter');
    expect(warn).toContain('metal');
    expect(warn).toContain('idle workers');
    expect(warn).toContain('soldiers');
    expect(warn).toContain('scientists');
  });
});
