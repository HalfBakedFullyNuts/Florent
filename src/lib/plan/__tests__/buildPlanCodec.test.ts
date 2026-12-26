import { describe, expect, it } from 'vitest';
import {
  createInitialGameState,
  addPlanet,
  addTransfer,
} from '../../game/gameState';
import { GameController } from '../../game/commands';
import { queueGlobalResearch, queueGlobalResearchWait } from '../../game/globalResearch';
import {
  decodeGameState,
  encodePlanSnapshotState,
  stripShareMetadataFromEncodedState,
} from '../../game/urlState';
import { createDemolishDef } from '../../game/demolish';
import { getDefs } from '../../sim/engine/defsRegistry';
import {
  PLAN_SNAPSHOT_PREFIX,
  decodeBuildPlan,
  encodeBuildPlan,
  extractBuildPlan,
  isBuildPlanEmpty,
  materializeBuildPlan,
} from '../index';
import { createEmptyTransportCargo } from '../../constants/transport';

describe('BuildPlan v5 snapshot codec (p5.)', () => {
  it('roundtrips planets, lanes, waits, shortfalls, demolish, research, flights, and share metadata', () => {
    let gs = createInitialGameState();
    const hw = gs.planets.get('planet-1')!;
    const ctrl = new GameController(hw, hw.timeline);
    const farmRes = ctrl.queueItem(1, 'farm', 1);
    expect(farmRes.success).toBe(true);
    ctrl.queueWaitItem(1, 'building', 3, false);
    const mineRes = ctrl.queueItem(1, 'metal_mine', 1, { allowShortfall: true });
    expect(mineRes.success).toBe(true);
    const demolishDef = createDemolishDef('farm', getDefs());
    ctrl.injectDef(1, demolishDef);
    ctrl.queueItem(1, demolishDef.id, 1);

    gs = queueGlobalResearch(gs, 'planet_management');
    gs = queueGlobalResearchWait(gs, 2);

    gs = addPlanet(gs, {
      name: 'Colony Beta',
      startTurn: 10,
      abundance: { metal: 1.5, mineral: 0.8, food: 1.2, energy: 1.0, research_points: 1.0 },
      space: { groundCap: 70, orbitalCap: 45 },
      expansion: {
        method: 'outpost',
        travelTicks: 5,
        sourcePlanetIndex: 0,
        departureTurn: 5,
      },
    });

    gs = addTransfer(gs, {
      sourcePlanetIndex: 0,
      destPlanetIndex: 1,
      shipId: 'freighter',
      shipCount: 1,
      departureTurn: 6,
      travelTicks: 5,
      cargo: { ...createEmptyTransportCargo(), metal: 5000, workers: 1000 },
    }).gameState;

    const share = { name: 'Fast Econ', author: 'Commander', sharedAt: '2026-12-26T00:00:00.000Z' };
    const plan = extractBuildPlan(gs, share);
    expect(isBuildPlanEmpty(plan)).toBe(false);
    expect(plan.planets).toHaveLength(2);
    expect(plan.planets[0].lanes.building).toEqual([
      { kind: 'item', itemId: 'farm', quantity: 1 },
      { kind: 'wait', turns: 3 },
      { kind: 'item', itemId: 'metal_mine', quantity: 1, allowShortfall: true },
      { kind: 'demolish', targetId: 'farm' },
    ]);
    expect(plan.research).toEqual([
      { kind: 'research', itemId: 'planet_management' },
      { kind: 'wait', turns: 2 },
    ]);
    expect(plan.flights).toHaveLength(1);

    const encoded = encodeBuildPlan(plan);
    expect(encoded.startsWith(PLAN_SNAPSHOT_PREFIX)).toBe(true);

    const decoded = decodeBuildPlan(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded).toEqual(plan);

    // Works seamlessly through urlState.decodeGameState & stripShareMetadataFromEncodedState
    const snap = decodeGameState(encoded);
    expect(snap?.v).toBe(5);
    expect(snap?.plan).toEqual(plan);
    expect(snap?.share?.n).toBe('Fast Econ');

    const stripped = stripShareMetadataFromEncodedState(encoded);
    expect(stripped.startsWith(PLAN_SNAPSHOT_PREFIX)).toBe(true);
    expect(decodeBuildPlan(stripped)?.share).toBeUndefined();
  });

  it('rejects malformed p5 payloads cleanly without throwing', () => {
    expect(decodeBuildPlan('not-p5')).toBeNull();
    expect(decodeBuildPlan('p5.!!!invalid!!!')).toBeNull();
    expect(decodeBuildPlan('p5.')).toBeNull();
    expect(decodeGameState('p5.AQID')).toBeNull();
  });

  it('produces identical Turn 20 homeworld economy after p5 encode -> materialize roundtrip', () => {
    let gs = createInitialGameState();
    const hw = gs.planets.get('planet-1')!;
    const ctrl = new GameController(hw, hw.timeline);
    ctrl.queueItem(1, 'farm', 1);
    ctrl.queueItem(1, 'metal_mine', 1);
    gs = queueGlobalResearch(gs, 'resource_collection');

    const encoded = encodePlanSnapshotState(gs);
    const decoded = decodeBuildPlan(encoded)!;
    const { gameState: materialized } = materializeBuildPlan(decoded, 200);

    const origT20 = hw.timeline!.getStateAtTurn(20)!;
    const matT20 = materialized.planets.get('planet-1')!.timeline!.getStateAtTurn(20)!;

    expect(matT20.stocks.metal).toBe(origT20.stocks.metal);
    expect(matT20.stocks.mineral).toBe(origT20.stocks.mineral);
    expect(matT20.stocks.food).toBe(origT20.stocks.food);
    expect(matT20.stocks.energy).toBe(origT20.stocks.energy);
    expect(matT20.completedCounts.farm).toBe(origT20.completedCounts.farm);
    expect(matT20.completedCounts.metal_mine).toBe(origT20.completedCounts.metal_mine);
    expect(matT20.population.workersTotal).toBe(origT20.population.workersTotal);
  });

  it('roundtrips invasion expansions, travelChoice, custom starting structures, 128 varint boundary, and by-name fallback entries', () => {
    const plan = {
      schemaVersion: 5 as const,
      planets: [
        {
          id: 'planet-1',
          config: {
            name: 'Homeworld',
            startTurn: 1,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 60, orbitalCap: 40 },
            starting: {
              workersTotal: 20000,
              structures: { metal_mine: 3, mineral_extractor: 2, farm: 1, solar_generator: 1 },
            },
          },
          lanes: {
            building: [
              { kind: 'item' as const, itemId: 'future_custom_building', quantity: 128 },
              { kind: 'item' as const, itemId: 'future_shortfall_building', quantity: 2, allowShortfall: true },
              { kind: 'demolish' as const, targetId: 'future_custom_building' },
            ],
            ship: [{ kind: 'item' as const, itemId: 'fighter', quantity: 128 }],
            colonist: [{ kind: 'item' as const, itemId: 'soldier', quantity: 256 }],
          },
        },
        {
          id: 'planet-2',
          config: {
            name: 'Invaded World',
            startTurn: 12,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 60, orbitalCap: 40 },
            starting: {
              workersTotal: 0,
              structures: { metal_mine: 0, mineral_extractor: 0, farm: 0, solar_generator: 0 },
            },
            expansion: {
              method: 'invasion' as const,
              travelChoice: 'galaxy_to_galaxy' as const,
              travelTicks: 128,
              sourcePlanetIndex: 0,
              departureTurn: 4,
              soldierCost: 500,
            },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
      ],
      research: [{ kind: 'research' as const, itemId: 'future_custom_research' }],
      flights: [
        {
          id: 'tr_1',
          sourcePlanetIndex: 0,
          destPlanetIndex: 1,
          shipId: 'merchant' as const,
          shipCount: 2,
          departureTurn: 12,
          travelTicks: 4,
          cargo: {
            metal: 128,
            mineral: 256,
            food: 64,
            energy: 32,
            workers: 500,
            soldiers: 100,
            scientists: 50,
          },
        },
      ],
    };

    const encoded = encodeBuildPlan(plan);
    const decoded = decodeBuildPlan(encoded);
    expect(decoded).toEqual(plan);
  });

  it('rejects wrong version, trailing bytes, invalid share marker, and zero-planet payloads', () => {
    const valid = encodeBuildPlan({
      schemaVersion: 5,
      planets: [
        {
          id: 'planet-1',
          config: {
            name: 'Homeworld',
            startTurn: 1,
            abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
            space: { groundCap: 60, orbitalCap: 40 },
            starting: {
              workersTotal: 0,
              structures: { metal_mine: 0, mineral_extractor: 0, farm: 0, solar_generator: 0 },
            },
          },
          lanes: { building: [], ship: [], colonist: [] },
        },
      ],
      research: [],
      flights: [],
    });

    const rawBytes = Buffer.from(valid.slice(PLAN_SNAPSHOT_PREFIX.length), 'base64url');
    // Wrong version byte (4 instead of 5)
    const badVersion = Buffer.from(rawBytes);
    badVersion[0] = 4;
    expect(decodeBuildPlan(`${PLAN_SNAPSHOT_PREFIX}${badVersion.toString('base64url')}`)).toBeNull();

    // Zero planets
    const zeroPlanets = Buffer.from(rawBytes);
    zeroPlanets[1] = 0;
    expect(decodeBuildPlan(`${PLAN_SNAPSHOT_PREFIX}${zeroPlanets.toString('base64url')}`)).toBeNull();

    // Invalid share marker byte (2 instead of 0/1)
    const badShare = Buffer.from(rawBytes);
    badShare[badShare.length - 1] = 2;
    expect(decodeBuildPlan(`${PLAN_SNAPSHOT_PREFIX}${badShare.toString('base64url')}`)).toBeNull();

    // Trailing garbage byte
    const withTrailing = Buffer.concat([rawBytes, Buffer.from([0x99])]);
    expect(decodeBuildPlan(`${PLAN_SNAPSHOT_PREFIX}${withTrailing.toString('base64url')}`)).toBeNull();
  });

  it('detects empty vs non-empty plans across every lane, research, and flights', () => {
    const base = extractBuildPlan(createInitialGameState());
    expect(isBuildPlanEmpty(base)).toBe(true);
    expect(isBuildPlanEmpty({ ...base, planets: [] })).toBe(true);
    expect(isBuildPlanEmpty({ ...base, research: [{ kind: 'wait', turns: 1 }] })).toBe(false);
    expect(
      isBuildPlanEmpty({
        ...base,
        flights: [
          {
            id: 'tr_1',
            sourcePlanetIndex: 0,
            destPlanetIndex: 0,
            shipId: 'freighter',
            shipCount: 1,
            departureTurn: 1,
            travelTicks: 1,
            cargo: createEmptyTransportCargo(),
          },
        ],
      }),
    ).toBe(false);

    const withShip = {
      ...base,
      planets: [{ ...base.planets[0], lanes: { building: [], ship: [{ kind: 'wait' as const, turns: 1 }], colonist: [] } }],
    };
    expect(isBuildPlanEmpty(withShip)).toBe(false);

    const withColonist = {
      ...base,
      planets: [{ ...base.planets[0], lanes: { building: [], ship: [], colonist: [{ kind: 'wait' as const, turns: 1 }] } }],
    };
    expect(isBuildPlanEmpty(withColonist)).toBe(false);
  });
});
