/**
 * Timeline management and recomputation
 * Fixed-length timeline architecture for simplified queue management
 */

import type { PlanetState } from '../sim/engine/types';
import { simulate, runTurn } from '../sim/engine/turn';
import { CompletionBuffer } from '../sim/engine/buffers';
import { cloneState } from '../sim/engine/helpers';
import { getLogger } from './logger';
import { computeNetOutputsPerTurn } from '../sim/engine/outputs';

export interface TimelineTurnEvent {
  turn: number;
  apply: (state: PlanetState) => void;
}

/**
 * Timeline state manager with a fixed turn window.
 */
export class Timeline {
  private static readonly DEFAULT_TURNS = 200;
  private static readonly LAZY_COMPUTE_BUFFER = 50; // Compute 50 turns ahead
  private states: PlanetState[];
  private totalTurns: number;
  private currentTurnIndex: number;
  private completionBuffer: CompletionBuffer;
  private stableFromTurn: number = -1; // Cache for stable state optimization
  private highestComputedIndex: number = 0; // Track how far we've computed
  private _batchDepth: number = 0; // Nesting depth for withBatch
  private _batchMinIndex: number = Infinity; // Lowest dirty index seen during batch
  private turnEvents: Map<number, Array<(state: PlanetState) => void>> = new Map();
  private maxScheduledEventTurn: number = -1;

  constructor(initialState: PlanetState, totalTurns: number = Timeline.DEFAULT_TURNS) {
    const sanitizedTotalTurns = Number.isFinite(totalTurns)
      ? Math.floor(totalTurns)
      : Timeline.DEFAULT_TURNS;

    this.totalTurns = Math.max(Timeline.DEFAULT_TURNS, sanitizedTotalTurns);
    this.states = new Array(this.totalTurns);
    this.states[0] = cloneState(initialState);
    this.currentTurnIndex = 0;
    this.completionBuffer = new CompletionBuffer();

    // Completely lazy initialization - don't compute anything upfront
    // Only compute when turns are actually requested (on-demand)
    // This makes initialization instant (0ms instead of 500-1000ms)
    // When a turn is requested, we compute that turn + 50 more as a buffer
    this.highestComputedIndex = 0;
  }

  /**
   * Open a batch manually. Must be paired with endBatch().
   * Prefer withBatch() for simpler call sites; use beginBatch/endBatch
   * when you need to interleave batch-unsafe operations (e.g. repackQueue)
   * between batched mutations.
   */
  beginBatch(): void {
    this._batchDepth++;
  }

  /**
   * Close a batch opened with beginBatch(). Fires the deferred recomputeAll
   * if any mutations occurred since beginBatch was called.
   */
  endBatch(): void {
    if (this._batchDepth > 0) {
      this._batchDepth--;
      if (this._batchDepth === 0) {
        const idx = this._batchMinIndex;
        this._batchMinIndex = Infinity;
        if (idx < Infinity) {
          this.recomputeAll(idx);
        }
      }
    }
  }

  /**
   * Batch multiple mutations into a single recomputeAll at the end.
   * The callback may call mutateAtTurn freely; forward simulation is deferred until
   * the outermost withBatch returns. Nested calls are safe (ref-counted).
   *
   * IMPORTANT: Do NOT call getStateAtTurn for FUTURE turns inside the callback.
   * Reads of the mutation turn (planTurn) are safe — mutateAtTurn writes it immediately.
   */
  withBatch(fn: () => void): void {
    this._batchDepth++;
    try {
      fn();
    } finally {
      this._batchDepth--;
      if (this._batchDepth === 0) {
        const idx = this._batchMinIndex;
        this._batchMinIndex = Infinity; // reset before recomputeAll so a throw doesn't leave stale index
        if (idx < Infinity) {
          this.recomputeAll(idx);
        }
      }
    }
  }

  /**
   * Read-only access to the internal simulated state at a specific turn without deep-cloning.
   * Callers MUST NOT mutate the returned object.
   */
  peekStateAtTurn(turn: number): PlanetState | undefined {
    const initialTurn = this.states[0]?.currentTurn || 1;
    const index = turn - initialTurn;

    if (index < 0 || index >= this.states.length) {
      return undefined;
    }

    if (this.stableFromTurn >= 0 && index > this.stableFromTurn) {
      if (!this.states[index]) {
        const stableState = this.states[this.stableFromTurn];
        this.states[index] = cloneState(stableState);
        this.states[index].currentTurn = stableState.currentTurn + (index - this.stableFromTurn);
      }
      return this.states[index];
    }

    if (index > this.highestComputedIndex) {
      const targetIndex = Math.min(index + Timeline.LAZY_COMPUTE_BUFFER, this.states.length - 1);
      this.computeUpToIndex(targetIndex);

      if (!this.states[index] && this.stableFromTurn >= 0 && index > this.stableFromTurn) {
        const stableState = this.states[this.stableFromTurn];
        this.states[index] = cloneState(stableState);
        this.states[index].currentTurn = stableState.currentTurn + (index - this.stableFromTurn);
      }
    }

    return this.states[index];
  }

  /**
   * Get state at specific turn
   * Automatically computes turns lazily if not yet computed
   */
  getStateAtTurn(turn: number): PlanetState | undefined {
    const state = this.peekStateAtTurn(turn);
    return state ? cloneState(state) : undefined;
  }

  /**
   * Get current turn number (not index)
   */
  getCurrentTurn(): number {
    // Ensure current state is computed before accessing
    this.ensureComputedUpTo(this.currentTurnIndex);
    return this.states[this.currentTurnIndex]?.currentTurn || 1;
  }

  getInitialTurn(): number {
    return this.states[0]?.currentTurn || 1;
  }

  /**
   * Get current state
   * Triggers lazy computation if current turn hasn't been computed yet
   */
  getCurrentState(): PlanetState {
    // Lazy computation: if current turn not yet computed, compute it
    if (this.currentTurnIndex > this.highestComputedIndex) {
      const targetIndex = Math.min(
        this.currentTurnIndex + Timeline.LAZY_COMPUTE_BUFFER,
        this.states.length - 1
      );
      this.computeUpToIndex(targetIndex);
    }
    return cloneState(this.states[this.currentTurnIndex]);
  }

  /**
   * Get total number of turns in the timeline (default 200, extendable).
   */
  getTotalTurns(): number {
    return this.states.length;
  }

  /**
   * Extend the timeline to accommodate more turns.
   * No-op if the timeline already covers the requested total.
   */
  extendToTotalTurns(newTotal: number): void {
    if (newTotal <= this.states.length) return;
    const expanded: PlanetState[] = new Array(newTotal);
    for (let i = 0; i < this.states.length; i++) {
      expanded[i] = this.states[i];
    }
    this.states = expanded;
    this.stableFromTurn = -1; // Invalidate stable-state shortcut — must compute new turns
  }

  /**
   * Populate pre-computed turn snapshots produced by the world-level simulator
   * so Timeline reads return those states directly without re-running per-planet ticks.
   */
  hydrateFromWorldStates(statesByWorldTurn: Map<number, PlanetState>, startTurn: number): void {
    const needed = Math.max(this.states.length, statesByWorldTurn.size);
    if (needed > this.states.length) {
      this.extendToTotalTurns(needed);
    }
    let highest = 0;
    for (const [worldTurn, snap] of statesByWorldTurn) {
      const idx = worldTurn - startTurn;
      if (idx < 0 || idx >= this.states.length) continue;
      this.states[idx] = cloneState(snap);
      if (idx > highest) highest = idx;
    }
    this.highestComputedIndex = highest;
    this.stableFromTurn = -1;
  }

  /**
   * Append a single scheduled turn event (> startTurn) incrementally without wiping
   * already-computed mutations at that turn; also retained for future recomputes.
   */
  addTurnEvent(turn: number, apply: (state: PlanetState) => void): void {
    const initialTurn = this.states[0]?.currentTurn || 1;
    if (turn <= initialTurn) return;

    const bucket = this.turnEvents.get(turn);
    if (bucket) {
      bucket.push(apply);
    } else {
      this.turnEvents.set(turn, [apply]);
    }
    if (turn > this.maxScheduledEventTurn) {
      this.maxScheduledEventTurn = turn;
    }

    const index = turn - initialTurn;
    if (index >= this.states.length) return;
    this.stableFromTurn = -1;
    if (index <= this.highestComputedIndex && this.states[index]) {
      apply(this.states[index]);
      if (index + 1 < this.states.length) {
        this.recomputeAll(index + 1);
      }
    }
  }

  /**
   * Register scheduled events that fire at specific turns (> startTurn) during simulation.
   * Recomputes from the earliest affected turn so future mutations preserve these events.
   */
  setTurnEvents(events: TimelineTurnEvent[]): void {
    const initialTurn = this.states[0]?.currentTurn || 1;
    let earliestChangedTurn = Infinity;
    for (const prevTurn of this.turnEvents.keys()) {
      earliestChangedTurn = Math.min(earliestChangedTurn, prevTurn);
    }

    this.turnEvents.clear();
    this.maxScheduledEventTurn = -1;

    for (const event of events) {
      if (event.turn <= initialTurn) continue;
      const bucket = this.turnEvents.get(event.turn);
      if (bucket) {
        bucket.push(event.apply);
      } else {
        this.turnEvents.set(event.turn, [event.apply]);
      }
      if (event.turn > this.maxScheduledEventTurn) {
        this.maxScheduledEventTurn = event.turn;
      }
      earliestChangedTurn = Math.min(earliestChangedTurn, event.turn);
    }

    if (earliestChangedTurn < Infinity) {
      this.stableFromTurn = -1;
      const fromIndex = Math.max(1, earliestChangedTurn - initialTurn);
      if (fromIndex < this.states.length && fromIndex <= this.highestComputedIndex) {
        this.recomputeAll(fromIndex);
      }
    }
  }

  private applyScheduledEventsForTurn(state: PlanetState): void {
    const handlers = this.turnEvents.get(state.currentTurn);
    if (!handlers || handlers.length === 0) return;
    for (const handler of handlers) {
      handler(state);
    }
  }

  /**
   * Ensure states are computed up to a given index
   * @param index - The index to ensure is computed
   */
  private ensureComputedUpTo(index: number): void {
    if (index > this.highestComputedIndex) {
      const targetIndex = Math.min(
        index + Timeline.LAZY_COMPUTE_BUFFER,
        this.states.length - 1
      );
      this.computeUpToIndex(targetIndex);
    }
  }

  /**
   * Compute turns up to a specific index (lazy computation)
   * @param targetIndex - The highest index to compute up to
   */
  private computeUpToIndex(targetIndex: number): void {
    if (targetIndex <= this.highestComputedIndex) {
      return; // Already computed
    }

    const start = performance.now();
    const startIndex = this.highestComputedIndex + 1;
    let lastComputedIndex = this.highestComputedIndex;

    for (let i = startIndex; i <= targetIndex; i++) {
      // Clone previous state and run turn
      this.states[i] = cloneState(this.states[i - 1]);
      runTurn(this.states[i], this.completionBuffer);
      this.applyScheduledEventsForTurn(this.states[i]);
      lastComputedIndex = i;

      // Detect stable state (no active items, no pending queues)
      if (this.stableFromTurn === -1 && this.isStableState(this.states[i])) {
        this.stableFromTurn = i;
        getLogger().logTimelineEvent(
          this.states[i].currentTurn,
          'stable_state',
          `Stable state detected at turn ${this.states[i].currentTurn}`
        );
        // For stable state, we can stop computing - all future turns are the same
        // We'll compute them on-demand if needed
        break;
      }
    }

    this.highestComputedIndex = lastComputedIndex;

    const duration = performance.now() - start;
    if (duration > 100) {
      getLogger().logTimelineEvent(
        this.states[this.highestComputedIndex]?.currentTurn || 0,
        'recompute',
        `Computed turns ${startIndex}-${this.highestComputedIndex} in ${duration.toFixed(1)}ms${this.stableFromTurn >= 0 ? `, stable from T${this.stableFromTurn}` : ''}`
      );
    }
  }

  /**
   * Recompute from a specific index (for mutations)
   * @param fromIndex - Starting index for recomputation
   */
  recomputeAll(fromIndex: number = 1): void {
    // Defer when inside a withBatch — track the minimum dirty index for the final flush
    if (this._batchDepth > 0) {
      this._batchMinIndex = Math.min(this._batchMinIndex, fromIndex);
      return;
    }

    // Reset stable state detection when recomputing
    this.stableFromTurn = -1;

    // If recomputing from the beginning, reset completion buffer
    if (fromIndex === 1) {
      this.completionBuffer.clear();
      this.highestComputedIndex = 0;
    } else {
      // When recomputing from a mutation, never jump past the already-computed frontier
      this.highestComputedIndex = Math.min(
        this.highestComputedIndex,
        Math.max(0, fromIndex - 1)
      );
    }

    // Compute up to where we were before, or at least to the lazy buffer
    const targetIndex = Math.max(
      this.highestComputedIndex + Timeline.LAZY_COMPUTE_BUFFER,
      Timeline.LAZY_COMPUTE_BUFFER
    );
    this.computeUpToIndex(Math.min(targetIndex, this.states.length - 1));
  }

  /**
   * Check if state is stable (no changes will occur in future turns)
   * 
   * A state is stable if and only if ALL of the following are true:
   * 1. All production lanes are completely empty (no active items, no pending items).
   * 2. There are no pending colonist conversions.
   * 3. Net resource outputs per turn are exactly zero for all resources.
   *    (If production > 0, stocks will grow; if production < 0, stocks will shrink and eventually hit bounds)
   * 4. Worker growth is zero (either because food is 0, or workers are at the housing cap, or no workers exist).
   */
  private isStableState(state: PlanetState): boolean {
    // 0. Check pending future scheduled turn events (expansions, transport arrivals/departures)
    if (this.maxScheduledEventTurn > state.currentTurn) {
      return false;
    }

    // 1. Check if all lanes are empty
    for (const lane of Object.values(state.lanes)) {
      if (lane.active !== null || lane.pendingQueue.length > 0) {
        return false;
      }
    }

    // 2. Check pending colonist conversions
    if (state.pendingColonistConversions && state.pendingColonistConversions.length > 0) {
      return false;
    }

    // 3. Check net resource outputs (must all be exactly 0)
    const outputs = computeNetOutputsPerTurn(state);
    if (
      outputs.metal !== 0 ||
      outputs.mineral !== 0 ||
      outputs.food !== 0 ||
      outputs.energy !== 0 ||
      outputs.research_points !== 0
    ) {
      return false;
    }

    // 4. Check worker growth
    // Growth condition:
    if (state.stocks.food > 0 && state.population.workersTotal > 0) {
      const availableHousing = state.housing.workerCap - state.population.workersTotal;
      if (availableHousing > 0) {
        // There is food, there are workers, and there is housing capacity. Growth will occur.
        return false;
      }
    }

    // If all checks pass, the state is mathematically stable.
    return true;
  }

  /**
   * Set current turn number (for time travel)
   * Accepts turn numbers, not indices
   */
  setCurrentTurn(turn: number): boolean {
    // Map turn number to array index (turn 1 = index 0)
    const initialTurn = this.states[0]?.currentTurn || 1;
    const index = turn - initialTurn;

    if (index < 0 || index >= this.states.length) {
      return false;
    }

    // Ensure the target turn is computed before switching to it
    this.ensureComputedUpTo(index);
    this.currentTurnIndex = index;
    return true;
  }

  /**
   * Advance to next turn
   * Simply advances the view index (all turns pre-computed)
   */
  nextTurn(): PlanetState {
    if (this.currentTurnIndex < this.states.length - 1) {
      this.currentTurnIndex += 1;
      getLogger().logTimelineEvent(
        this.getCurrentTurn(),
        'advance',
        `Advanced to turn ${this.getCurrentTurn()}`
      );
    }
    return this.getCurrentState();
  }

  /**
   * Simulate N turns by advancing the view (backward compatibility)
   * Triggers lazy computation as needed
   */
  simulateTurns(count: number): void {
    // Advance current turn index by count (max at 199)
    const newIndex = this.currentTurnIndex + count;
    const targetIndex = Math.min(newIndex, this.states.length - 1);

    // Ensure target turn is computed
    this.ensureComputedUpTo(targetIndex);
    this.currentTurnIndex = targetIndex;
  }

  /**
   * Apply a state mutation at specific turn and recompute from that point forward
   * This is used by the commands API to apply changes
   */
  mutateAtTurn(turn: number, mutation: (state: PlanetState) => void): boolean {
    // Map turn number to array index
    const initialTurn = this.states[0]?.currentTurn || 1;
    const index = turn - initialTurn;

    if (index < 0 || index >= this.states.length) {
      return false;
    }

    // Ensure the state at the target turn is computed
    this.ensureComputedUpTo(index);

    // If state still doesn't exist (stable state detected), create from template
    if (!this.states[index] && this.stableFromTurn >= 0 && index > this.stableFromTurn) {
      const stableState = this.states[this.stableFromTurn];
      this.states[index] = cloneState(stableState);
      this.states[index].currentTurn = stableState.currentTurn + (index - this.stableFromTurn);
    }

    // Get the state at the target turn
    const state = this.states[index];

    // Apply the mutation
    mutation(state);

    // Log the mutation
    getLogger().logTimelineEvent(
      turn,
      'mutation',
      `State mutated at turn ${turn}`,
      this.states.length - turn
    );

    // Recompute from the next index forward (index+1) so the mutation at index is preserved
    // The mutation affects the state AT this index, so we recompute from the NEXT index
    if (index + 1 < this.states.length) {
      this.recomputeAll(index + 1);
    }

    return true;
  }

  /**
   * Reset timeline to initial state and recompute the current turn window.
   */
  reset(initialState: PlanetState): void {
    this.states = new Array(this.totalTurns);
    this.states[0] = cloneState(initialState);
    this.currentTurnIndex = 0;
    this.completionBuffer.clear();
    this.recomputeAll();
  }

  /**
   * Get all states (for debugging/visualization)
   * Returns clones to prevent mutation
   */
  getAllStates(): PlanetState[] {
    // Ensure all states are computed before returning
    this.ensureComputedUpTo(this.states.length - 1);

    // Fill in any missing states from stable state template
    if (this.stableFromTurn >= 0) {
      const stableState = this.states[this.stableFromTurn];
      for (let i = this.stableFromTurn + 1; i < this.states.length; i++) {
        if (!this.states[i]) {
          this.states[i] = cloneState(stableState);
          this.states[i].currentTurn = stableState.currentTurn + (i - this.stableFromTurn);
        }
      }
    }

    return this.states.map((s) => cloneState(s));
  }
}
