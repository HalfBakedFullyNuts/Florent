import { describe, it, expect } from 'vitest';
import { decodeGameState, replayCommands } from '../urlState';
import {
  createInitialGameState,
  syncLocalResearchGatesIfStale,
  syncPlanetResearchGatesInPlace,
} from '../gameState';
import { GameController } from '../commands';
import { diagnoseController } from '../planGuard';
import { getLaneView } from '../selectors';
import {
  getDependentQueueItems,
  isPrereqSatisfiedInPlan,
  validateAllQueueItems,
} from '../validation';
import { getResearchCompletionTurns } from '../globalResearch';
import type { LaneId, PlanetState } from '../../sim/engine/types';

// Real-world multi-lane build list with scientists, research-gated buildings/ships, and duplicate habitats
const COMPLEX_BUILD = 'q4.BAEJSG9tZXdvcmxkHEAosOoBAwMBARIAMwAyADQANgA3ADgAOQBLAEkASgBIADoAOwA8AEAAWQA9AEEBMQAhACEAHgAhAAsAHgAeACoAIQAhACEAHgAcAB4AHgALABkAKgAoAB4AHgAhACEAIQAeAB4AEAADABsAAAApABAAFAAUABAABwAGABAAFAAgABoALQAHAAcABgAGABQABgAHEAJXCgAlACUAJQAlACUAJQAlACUAJQAlACUAJQAlACUAWA0CJygCJywCJyoCJz0CJ0cCJ0UCJ0ICJ0ACJz4CJyMCJygCJ7kBAizpBQcKQnVpbGQgbGlzdAhXb2xmcGFjaxgyMDI2LTEyLTIzVDIxOjA5OjUxLjkwNlo';

describe('queue change validation and research gate regressions', () => {
  it('produces zero false REQ_MISSING warnings on a valid complex build list at T1', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    const t1 = planet.timeline!.getStateAtTurn(1)!;
    const getEntries = (s: PlanetState, l: LaneId) => getLaneView(s, l).entries;

    const invalid = validateAllQueueItems(t1, getEntries).filter((r) => !r.valid);
    expect(invalid).toEqual([]);
  });

  it('syncs local research minStartTurn after replaying compact share links', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    const fastExpansionTurn = getResearchCompletionTurns(gs).get('fast_expansion');
    const colShip = planet.timeline!
      .getStateAtTurn(1)!
      .lanes.ship.pendingQueue.find((item) => item.itemId === 'colonization_ship');

    expect(fastExpansionTurn).toBeDefined();
    expect(colShip?.minStartTurn).toBe(fastExpansionTurn);
  });

  it('never blames missing research when that research is already scheduled/completed', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    const controller = new GameController(planet, planet.timeline);
    const { problems } = diagnoseController(controller, 1);

    // Core Mineral Extractor Research finishes at T154 (before T200) — must not claim it is missing
    const coreMinProblem = problems.find((p) => p.itemId === 'core_mineral_extractor');
    expect(coreMinProblem).toBeDefined();
    expect(coreMinProblem?.detail).not.toContain('missing Core Mineral Extractor Research');

    // Core Metal Mine Research finishes at T210 (after T200) — should say waiting, not missing
    const coreMetProblem = problems.find((p) => p.itemId === 'core_metal_mine');
    expect(coreMetProblem).toBeDefined();
    expect(coreMetProblem?.detail).toContain('waiting for Core Metal Mine Research (T210)');
  });

  it('updates local research gates immediately when scientist queue changes', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    const controller = new GameController(planet, planet.timeline);

    const beforeTurn = getResearchCompletionTurns(gs).get('fast_expansion')!;
    // Remove all queued scientist batches so global RP slows down and fast_expansion shifts later
    const sciIds = getLaneView(controller.getStateAtTurn(1)!, 'colonist')
      .entries.filter((e) => e.itemId === 'scientist')
      .map((e) => e.id);
    for (const id of sciIds) {
      controller.cancelPlannedItem('colonist', id);
    }

    const afterTurn = getResearchCompletionTurns(gs).get('fast_expansion')!;
    expect(afterTurn).toBeGreaterThan(beforeTurn);

    const changed = syncPlanetResearchGatesInPlace(gs, 'planet-1');
    expect(changed).toBe(true);

    const colShip = planet.timeline!
      .getStateAtTurn(1)!
      .lanes.ship.pendingQueue.find((item) => item.itemId === 'colonization_ship');
    expect(colShip?.minStartTurn).toBe(afterTurn);
  });

  it('distinguishes cancelling a spare prerequisite from cancelling the only prerequisite before dependents', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    const controller = new GameController(planet, planet.timeline);
    const getEntries = (s: PlanetState, l: LaneId) => getLaneView(s, l).entries;

    // Queue a spare second launch_site at the end of the building queue (launch_site is non-unique)
    const spareRes = controller.queueItem(1, 'launch_site', 1, { force: true });
    expect(spareRes.success).toBe(true);

    const t1 = controller.getStateAtTurn(1)!;
    const launchSites = getEntries(t1, 'building').filter((e) => e.itemId === 'launch_site');
    const shipyard = getEntries(t1, 'building').find((e) => e.itemId === 'shipyard')!;
    expect(launchSites.length).toBe(2);

    // Cancelling the spare 2nd launch_site (after Shipyard) breaks nothing
    expect(getDependentQueueItems(t1, launchSites[1], 'building', getEntries)).toEqual([]);
    // Cancelling the 1st launch_site (the only one before Shipyard) breaks Shipyard
    const depsForFirst = getDependentQueueItems(t1, launchSites[0], 'building', getEntries);
    expect(depsForFirst.map((d) => d.entry.id)).toContain(shipyard.id);

    // After cancelling the spare 2nd launch_site, Shipyard's launch_site prereq is still satisfied
    controller.cancelPlannedItem('building', launchSites[1].id);
    const afterCancelT1 = controller.getStateAtTurn(1)!;
    expect(isPrereqSatisfiedInPlan(afterCancelT1, 'building', shipyard.id, 'launch_site')).toBe(true);
  });

  it('preserves extended 400-turn timelines when syncing research gates', () => {
    const snap = decodeGameState(COMPLEX_BUILD)!;
    const gs = replayCommands(createInitialGameState(), snap.cmds);
    const planet = gs.planets.get('planet-1')!;
    planet.timeline!.extendToTotalTurns(400);

    // Remove scientist batches so syncLocalResearchGatesIfStale detects stale gates and rebuilds
    const controller = new GameController(planet, planet.timeline);
    const sciIds = getLaneView(controller.getStateAtTurn(1)!, 'colonist')
      .entries.filter((e) => e.itemId === 'scientist')
      .map((e) => e.id);
    for (const id of sciIds) {
      controller.cancelPlannedItem('colonist', id);
    }

    const synced = syncLocalResearchGatesIfStale(gs);
    expect(synced.planets.get('planet-1')!.timeline!.getTotalTurns()).toBe(400);
  });
});
