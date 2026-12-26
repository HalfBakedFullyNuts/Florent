/**
 * Extract an immutable declarative BuildPlan from a live GameState.
 */

import type { GameState } from '../game/gameState';
import { getGlobalResearchPlanView } from '../game/globalResearch';
import { getLaneView } from '../game/selectors';
import { DEMOLISH_PREFIX } from '../sim/engine/demolish';
import { DEFAULT_ADDED_PLANET_STARTING } from '../constants/planet';
import { normalizeTransportCargo } from '../constants/transport';
import type {
  BuildPlan,
  PlanetPlan,
  PlanFlight,
  PlanLaneEntry,
  PlanResearchEntry,
  PlanShareMetadata,
} from './types';

interface EntryLike {
  itemId: string;
  quantity: number;
  turnsRemaining: number;
  status?: string;
  queuedTurn?: number;
  startTurn?: number;
  completionTurn?: number;
  eta?: number | null;
  isWait?: boolean;
  isAutoWait?: boolean;
  allowShortfall?: boolean;
}

function getPlannedWaitTurns(item: EntryLike): number {
  const start = item.startTurn ?? item.queuedTurn;
  const end = item.completionTurn ?? item.eta ?? undefined;
  if (start !== undefined && end !== undefined && end >= start) {
    return Math.max(1, end - start + 1);
  }
  return Math.max(1, item.turnsRemaining || 0);
}

function extractLaneEntries(items: EntryLike[]): PlanLaneEntry[] {
  const out: PlanLaneEntry[] = [];
  for (const item of items) {
    if (item.isAutoWait) continue;
    if (item.isWait || item.itemId === '__wait__') {
      const turns = getPlannedWaitTurns(item);
      if (turns > 0) out.push({ kind: 'wait', turns });
      continue;
    }
    if (item.itemId.startsWith(DEMOLISH_PREFIX)) {
      out.push({ kind: 'demolish', targetId: item.itemId.slice(DEMOLISH_PREFIX.length) });
      continue;
    }
    out.push(
      item.allowShortfall
        ? { kind: 'item', itemId: item.itemId, quantity: item.quantity, allowShortfall: true }
        : { kind: 'item', itemId: item.itemId, quantity: item.quantity },
    );
  }
  return out;
}

function extractResearchEntries(items: EntryLike[]): PlanResearchEntry[] {
  const out: PlanResearchEntry[] = [];
  for (const item of items) {
    if (item.isAutoWait) continue;
    if (item.isWait || item.itemId === '__wait__') {
      const turns = getPlannedWaitTurns(item);
      if (turns > 0) out.push({ kind: 'wait', turns });
      continue;
    }
    out.push({ kind: 'research', itemId: item.itemId });
  }
  return out;
}

export function extractBuildPlan(
  gameState: GameState,
  share?: PlanShareMetadata | null,
): BuildPlan {
  const planets: PlanetPlan[] = [];
  for (const planet of gameState.planets.values()) {
    const startState = planet.timeline?.getStateAtTurn(planet.startTurn) ?? planet;
    const totalTurns = planet.timeline?.getTotalTurns() ?? 200;
    const endTurn = planet.startTurn + totalTurns - 1;
    const finalState = planet.timeline?.getStateAtTurn(endTurn) ?? startState;

    planets.push({
      id: planet.id,
      config: {
        name: planet.name,
        startTurn: planet.startTurn,
        abundance: {
          metal: startState.abundance?.metal ?? 1,
          mineral: startState.abundance?.mineral ?? 1,
          food: startState.abundance?.food ?? 1,
          energy: startState.abundance?.energy ?? 1,
          research_points: startState.abundance?.research_points ?? 1,
        },
        space: {
          groundCap: startState.space?.groundCap ?? 60,
          orbitalCap: startState.space?.orbitalCap ?? 40,
        },
        starting: {
          workersTotal: startState.population?.workersTotal ?? DEFAULT_ADDED_PLANET_STARTING.workersTotal,
          structures: {
            metal_mine: startState.completedCounts?.metal_mine ?? 0,
            mineral_extractor: startState.completedCounts?.mineral_extractor ?? 0,
            farm: startState.completedCounts?.farm ?? 0,
            solar_generator: startState.completedCounts?.solar_generator ?? 0,
          },
        },
        expansion: planet.expansion ? { ...planet.expansion } : undefined,
      },
      lanes: {
        building: extractLaneEntries(getLaneView(finalState, 'building').entries),
        ship: extractLaneEntries(getLaneView(finalState, 'ship').entries),
        colonist: extractLaneEntries(getLaneView(finalState, 'colonist').entries),
      },
    });
  }

  const researchLane = getGlobalResearchPlanView(gameState).snapshot.lane;
  const research = extractResearchEntries([
    ...researchLane.completionHistory,
    ...(researchLane.active ? [researchLane.active] : []),
    ...researchLane.pendingQueue,
  ]);

  const flights: PlanFlight[] = (gameState.transfers ?? []).map((t) => ({
    id: t.id,
    sourcePlanetIndex: t.sourcePlanetIndex,
    destPlanetIndex: t.destPlanetIndex,
    shipId: t.shipId,
    shipCount: t.shipCount,
    departureTurn: t.departureTurn,
    travelTicks: t.travelTicks,
    cargo: normalizeTransportCargo(t.cargo),
  }));

  const plan: BuildPlan = {
    schemaVersion: 5,
    planets,
    research,
    flights,
  };
  if (share) plan.share = { ...share };
  return plan;
}

export function isBuildPlanEmpty(plan: BuildPlan): boolean {
  if (plan.planets.length > 1) return false;
  if (plan.research.length > 0) return false;
  if (plan.flights.length > 0) return false;
  const home = plan.planets[0];
  if (!home) return true;
  return (
    home.lanes.building.length === 0 &&
    home.lanes.ship.length === 0 &&
    home.lanes.colonist.length === 0
  );
}
