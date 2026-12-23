import { describe, it, expect } from 'vitest';
import {
  addPlanet,
  cancelTradeRoute,
  createInitialGameState,
  createTradeRoute,
  removePlanet,
  validateTradeRoute,
  type GameState,
  type PlanetConfig,
} from '../gameState';
import {
  CommandHistory,
  decodeGameState,
  encodeCompactShareState,
  encodeGameState,
  extractPlanetConfigs,
  replayCommands,
} from '../urlState';

function createTwoPlanetState(): GameState {
  const initial = createInitialGameState();
  const colonyConfig: PlanetConfig = {
    name: 'Colony Alpha',
    startTurn: 10,
    abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
    space: { groundCap: 60, orbitalCap: 40 },
  };
  return addPlanet(initial, colonyConfig);
}

describe('trade routes engine and URL persistence', () => {
  it('validates and executes a one-way cargo transfer between two planets', () => {
    const state = createTwoPlanetState();
    const hwBefore = state.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!;
    const colBefore = state.planets.get('planet-2')!.timeline!.getStateAtTurn(22)!;

    const params = {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 12,
      cargo: { metal: 10000, mineral: 5000, food: 0, energy: 2000 },
    };

    expect(validateTradeRoute(state, params)).toEqual({ valid: true, errors: [] });

    const next = createTradeRoute(state, params);
    expect(next.tradeRoutes).toHaveLength(1);
    expect(next.tradeRoutes[0].travelTicks).toBe(12);
    expect(next.tradeRoutes[0].arrivalTurn).toBe(22);

    const hwDep = next.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!;
    expect(hwDep.stocks.metal).toBe(hwBefore.stocks.metal - 10000);
    expect(hwDep.stocks.mineral).toBe(hwBefore.stocks.mineral - 5000);
    expect(hwDep.stocks.energy).toBe(hwBefore.stocks.energy - 2000);
    expect(hwDep.completedCounts.freighter ?? 0).toBe(0);

    const colBeforeArrival = next.planets.get('planet-2')!.timeline!.getStateAtTurn(21)!;
    expect(colBeforeArrival.completedCounts.freighter ?? 0).toBe(0);

    const colArrival = next.planets.get('planet-2')!.timeline!.getStateAtTurn(22)!;
    expect(colArrival.stocks.metal).toBe(colBefore.stocks.metal + 10000);
    expect(colArrival.stocks.mineral).toBe(colBefore.stocks.mineral + 5000);
    expect(colArrival.stocks.energy).toBe(colBefore.stocks.energy + 2000);
    expect(colArrival.completedCounts.freighter).toBe(1);
  });

  it('rejects invalid travel ticks, missing ships, or arrivals before destination start', () => {
    const state = createTwoPlanetState();

    const zeroTicks = validateTradeRoute(state, {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 0,
      cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
    });
    expect(zeroTicks.valid).toBe(false);
    expect(zeroTicks.errors.some((e) => /at least 1/i.test(e))).toBe(true);

    const tooEarly = validateTradeRoute(state, {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 1,
      travelTicks: 5,
      cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
    });
    expect(tooEarly.valid).toBe(false);
    expect(tooEarly.errors.some((e) => /before destination planet start/i.test(e))).toBe(true);

    const noMerchant = validateTradeRoute(state, {
      shipId: 'merchant',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 5,
      cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
    });
    expect(noMerchant.valid).toBe(false);
    expect(noMerchant.errors.some((e) => /no merchant available/i.test(e))).toBe(true);
  });

  it('blocks a second route when the single starter freighter is already used, and allows returning it after arrival', () => {
    const state = createTwoPlanetState();
    const afterOut = createTradeRoute(state, {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 6,
      cargo: { metal: 5000, mineral: 0, food: 0, energy: 0 },
    });

    // Planet-1 no longer has a freighter at turn 10 or turn 12
    expect(
      validateTradeRoute(afterOut, {
        shipId: 'freighter',
        sourcePlanetId: 'planet-1',
        destinationPlanetId: 'planet-2',
        departureTurn: 12,
        travelTicks: 6,
        cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
      }).valid,
    ).toBe(false);

    // Planet-2 receives the freighter on turn 16 and can send it back!
    const returnValidation = validateTradeRoute(afterOut, {
      shipId: 'freighter',
      sourcePlanetId: 'planet-2',
      destinationPlanetId: 'planet-1',
      departureTurn: 16,
      travelTicks: 6,
      cargo: { metal: 1000, mineral: 0, food: 0, energy: 0 },
    });
    expect(returnValidation).toEqual({ valid: true, errors: [] });
  });

  it('restores ship and stocks when a trade route is cancelled and prunes routes on planet removal', () => {
    const state = createTwoPlanetState();
    const hwBefore = state.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!;

    const withRoute = createTradeRoute(state, {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 8,
      cargo: { metal: 5000, mineral: 0, food: 0, energy: 0 },
    });
    const cancelled = cancelTradeRoute(withRoute, withRoute.tradeRoutes[0].id);

    const hwAfterCancel = cancelled.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!;
    expect(hwAfterCancel.stocks.metal).toBe(hwBefore.stocks.metal);
    expect(hwAfterCancel.completedCounts.freighter).toBe(1);

    const pruned = removePlanet(withRoute, 'planet-2');
    expect(pruned.tradeRoutes).toHaveLength(0);
    expect(pruned.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!.completedCounts.freighter).toBe(1);
  });

  it('round-trips trade routes through binary b3 URLs and compact q4 share URLs', () => {
    const history = new CommandHistory();
    let state = createInitialGameState();
    const colonyConfig: PlanetConfig = {
      name: 'Colony Beta',
      startTurn: 10,
      abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
      space: { groundCap: 60, orbitalCap: 40 },
    };
    state = addPlanet(state, colonyConfig);
    history.recordAddPlanet(colonyConfig);

    const routeParams = {
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 11,
      cargo: { metal: 4000, mineral: 2000, food: 500, energy: 1500 },
    };
    state = createTradeRoute(state, routeParams);
    history.recordTradeRoute(0, 1, 'tr_1', routeParams);

    // Binary v3 round-trip
    const b3Encoded = encodeGameState(extractPlanetConfigs(state), history.getCommands());
    expect(b3Encoded.startsWith('b3.')).toBe(true);
    const b3Decoded = decodeGameState(b3Encoded);
    expect(b3Decoded).not.toBeNull();
    const b3Replayed = replayCommands(createInitialGameState(), b3Decoded!.cmds);
    expect(b3Replayed.tradeRoutes).toHaveLength(1);
    expect(b3Replayed.tradeRoutes[0]).toMatchObject({
      shipId: 'freighter',
      departureTurn: 10,
      travelTicks: 11,
      arrivalTurn: 21,
      cargo: { metal: 4000, mineral: 2000, food: 500, energy: 1500 },
      cancelled: false,
    });

    // Reloaded CommandHistory can cancel the reloaded route cleanly
    const reloadedHistory = new CommandHistory();
    reloadedHistory.loadFromSnapshot(b3Decoded!.cmds);
    reloadedHistory.recordCancelTradeRoute('tr_1');
    const cancelledEncoded = encodeGameState(extractPlanetConfigs(state), reloadedHistory.getCommands());
    expect(cancelledEncoded.startsWith('b3.')).toBe(true);
    const cancelledReplayed = replayCommands(createInitialGameState(), decodeGameState(cancelledEncoded)!.cmds);
    expect(cancelledReplayed.tradeRoutes[0].cancelled).toBe(true);

    // Compact q4 share round-trip
    const q4Encoded = encodeCompactShareState(state, { name: 'Trade Test', author: 'Commander' });
    expect(q4Encoded.startsWith('q4.')).toBe(true);
    const q4Decoded = decodeGameState(q4Encoded);
    expect(q4Decoded).not.toBeNull();
    const q4Replayed = replayCommands(createInitialGameState(), q4Decoded!.cmds);
    expect(q4Replayed.tradeRoutes).toHaveLength(1);
    expect(q4Replayed.tradeRoutes[0].travelTicks).toBe(11);
    expect(q4Replayed.tradeRoutes[0].arrivalTurn).toBe(21);
  });
});
