import { beforeEach, describe, expect, it } from 'vitest';
import { usePlannerStore } from '../plannerStore';
import { createInitialGameState } from '../../game/gameState';
import { GameController } from '../../game/commands';
import { decodeGameState, encodePlanSnapshotState } from '../../game/urlState';

describe('usePlannerStore (Zustand)', () => {
  beforeEach(() => {
    usePlannerStore.getState().resetStore();
  });

  it('tracks wait-code sequence and unlocks extended view cleanly', () => {
    const store = usePlannerStore.getState();
    store.recordWaitCodeAttempt(99);
    expect(usePlannerStore.getState().waitCodeStage).toBe(1);
    store.recordWaitCodeAttempt(67);
    expect(usePlannerStore.getState().waitCodeStage).toBe(2);
    store.chooseWaitCodeSignal('awoo');
    expect(usePlannerStore.getState().waitCodeCounts.awoo).toBe(1);
    expect(usePlannerStore.getState().extendedViewUnlocked).toBe(true);
  });

  it('manages undo stack labels and pop/discard transitions', () => {
    const state = usePlannerStore.getState();
    state.pushUndo(
      {
        planetId: 'planet-1',
        planStart: null,
        research: state.gameState.globalResearch,
        history: state.commandHistory.checkpoint(),
        viewTurn: 1,
      },
      'Adding Farm',
    );
    expect(usePlannerStore.getState().undoLabel).toBe('Adding Farm');

    const popped = usePlannerStore.getState().popUndo();
    expect(popped?.label).toBe('Adding Farm');
    expect(usePlannerStore.getState().undoLabel).toBeNull();
  });

  it('reconstructs p5 BuildPlan snapshots directly via simulateWorld', () => {
    const gs = createInitialGameState();
    const hw = gs.planets.get('planet-1')!;
    new GameController(hw, hw.timeline).queueItem(1, 'farm', 1);

    const encoded = encodePlanSnapshotState(gs);
    const snapshot = decodeGameState(encoded)!;
    expect(snapshot.plan).toBeDefined();

    const reconstructed = usePlannerStore.getState().reconstructFromSnapshot(snapshot);
    const t10 = reconstructed.planets.get('planet-1')!.timeline!.getStateAtTurn(10)!;
    expect(t10.completedCounts.farm).toBe(2); // 1 starter + 1 built
  });
});
