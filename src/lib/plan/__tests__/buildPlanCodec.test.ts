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
});
