/**
 * Demolish item identity primitives (engine-level).
 *
 * A demolish work item's itemId is the target structure id prefixed with
 * DEMOLISH_PREFIX. Completions use this to reverse a building's effects.
 */

import type { ItemDefinition, LaneId, UnitType } from './types';

export const DEMOLISH_PREFIX = '__demolish__:';

/** Return the target structure id from a demolish item id, or null. */
export function demolishTarget(itemId: string): string | null {
  return itemId.startsWith(DEMOLISH_PREFIX) ? itemId.slice(DEMOLISH_PREFIX.length) : null;
}

/** Create the synthetic ItemDefinition for demolishing `structureId`. */
export function createDemolishDef(
  structureId: string,
  defs: Record<string, ItemDefinition>,
): ItemDefinition {
  const target = defs[structureId];
  if (!target) throw new Error(`createDemolishDef: no def for "${structureId}"`);

  const baseDuration = target.durationTurns ?? 1;
  const demolishDuration = Math.max(1, Math.ceil(baseDuration / 2));

  return {
    id: `${DEMOLISH_PREFIX}${structureId}`,
    name: `Demolish ${target.name}`,
    lane: 'building' as LaneId,
    type: 'structure' as UnitType,
    tier: target.tier ?? 0,
    durationTurns: demolishDuration,
    costsPerUnit: {
      metal: 0,
      mineral: 0,
      food: 0,
      energy: 0,
      research_points: 0,
      workers: target.costsPerUnit?.workers ?? 0,
      space: 0,
      space_orbital: 0,
    },
    effectsOnComplete: {},
    upkeepPerUnit: {
      metal: 0,
      mineral: 0,
      food: 0,
      energy: 0,
      research_points: 0,
    },
    prerequisites: [structureId],
    isAbundanceScaled: false,
  };
}
