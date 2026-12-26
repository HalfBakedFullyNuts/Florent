/**
 * Materialize an immutable BuildPlan into a live GameState backed by simulateWorld.
 */

import type { GameState, ExtendedPlanetState, PlanetTransfer } from '../game/gameState';
import { createInitialGlobalResearchState } from '../game/gameState';
import { Timeline } from '../game/state';
import { getDefs } from '../sim/engine/defsRegistry';
import { simulateWorld } from '../sim/world/simulateWorld';
import type { WorldTimeline } from '../sim/world/types';
import type { BuildPlan } from './types';

export interface MaterializedPlan {
  gameState: GameState;
  worldTimeline: WorldTimeline;
}

/**
 * Runs the unified world-level simulator for `plan` and bridges the result into
 * a GameState whose per-planet Timelines are seeded from the simulated world states.
 */
export function materializeBuildPlan(
  plan: BuildPlan,
  totalTurns: number = 200,
): MaterializedPlan {
  const defs = getDefs();
  const worldTimeline = simulateWorld(plan, defs, totalTurns);

  const planets = new Map<string, ExtendedPlanetState>();
  plan.planets.forEach((planetPlan, idx) => {
    const statesMap = worldTimeline.planetStates.get(planetPlan.id);
    const startTurn = planetPlan.config.startTurn;
    const startState = statesMap?.get(startTurn);
    if (!startState) return;

    const timeline = new Timeline(startState, totalTurns);
    if (statesMap) {
      timeline.hydrateFromWorldStates(statesMap, startTurn);
    }

    const extended: ExtendedPlanetState = {
      ...startState,
      id: planetPlan.id || `planet-${idx + 1}`,
      name: planetPlan.config.name,
      startTurn,
      currentTurn: startTurn,
      expansion: planetPlan.config.expansion ? { ...planetPlan.config.expansion } : undefined,
      timeline,
    };
    planets.set(extended.id, extended);
  });

  const researchStart = worldTimeline.researchStates.get(1);
  const globalResearch = researchStart
    ? {
        stock: researchStart.stock,
        lane: researchStart.lane,
        completed: [...researchStart.completed],
      }
    : createInitialGlobalResearchState();

  const transfers: PlanetTransfer[] = plan.flights.map((f, idx) => ({
    id: f.id || `tr_${idx + 1}`,
    sourcePlanetIndex: f.sourcePlanetIndex,
    destPlanetIndex: f.destPlanetIndex,
    shipId: f.shipId,
    shipCount: f.shipCount,
    departureTurn: f.departureTurn,
    travelTicks: f.travelTicks,
    cargo: { ...f.cargo },
  }));

  const firstPlanetId = Array.from(planets.keys())[0] ?? 'planet-1';
  const gameState: GameState = {
    planets,
    currentPlanetId: firstPlanetId,
    globalResearch,
    transfers,
    nextPlanetId: planets.size + 1,
    nextTransferId: transfers.length + 1,
    maxPlanets: Math.max(6, planets.size),
  };

  return { gameState, worldTimeline };
}
