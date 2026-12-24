import { describe, expect, test } from 'vitest';
import { decodeGameState, replayCommands } from '../urlState';
import { createInitialGameState } from '../gameState';
import { getGlobalResearchLaneView } from '../globalResearch';
import { diagnoseController } from '../planGuard';
import { GameController } from '../commands';
import { getLaneView } from '../selectors';

type ReplayCmds = Parameters<typeof replayCommands>[1];

const REFERENCE_Q =
  'q4.BAMJSG9tZXdvcmxkHEAosOoBAwMBAQZQbGFuZXTjAwBGAEYARgBGAGQFAAEGUGxhbmV06wMARgBGAEYARgBkiCcDAugHAAEZADIAMwA2ADcAOABLAEkASAA5ADoANABAAFkASgA7ADwAPQA-AGAAYQBiAE0ATgBPAFEDMgALACEAIQAeAB4AIQAeACoAIQAeACEAHAALABkAGgAoAB4AIQAqAB4AEAADACkACwAHAAcABgAGABAAIAAtABAAEAAHAAYABgAHAAcABgAGAAcAFAApABQAKQAUACkAFAApABQMAlcKACUAJQAlACUAJQAlACUAJQAlACUCWAINAicoAidAAidKAidJAidHAidFAidCAidNAiddAidGAidsAidRAidMLgAhAB4AIQAeACEAHgAeACEACwAaACoAHgAhACEAHgAeACEAJgAqAB4AIQAhAB4AHAAZAAMAKQAHAAYABwAGAAcABgAHAAYABwAGAAYAKQAHAAcABgAGABQAFAAUAAICJ8QCAicVLQAhAB4AHgAhACEAHgAeACEAIQAeACoAIQAeAB4AIQAhAB4AKgAaACEAHgAeACEAIQAeAB4AKgAhACEAHgAeAB4AIQAhACoACwAeACEAIQAeAB4AIQAqABwAAwAABwpCdWlsZCBsaXN0CFdvbGZwYWNrGDIwMjYtMTItMjRUMTQ6Mzk6MTIuNjk2WgwAAQABAwIIAQEAAAF7AgehRcACuwkAAQABfQIIAQEAAAF_Ag_QQeArXIQpAAIAAYEBAggBAgAAAY8BAg_AqQeA8QSKQpE1AAIAAZEBAggBAgAAAbkBAg_AqQeA8QTVEZMOAAEAAbsBAggBAQAAAb0BAguEwQSYgASpNwACAAG_AQIIAQIAAAHBAQIH6JcD0P8BjQI';

describe('legacy build list replay resilience', () => {
  test(
    'replays the 3-planet 12-transfer reference share link without drops or crashes',
    () => {
      const snap = decodeGameState(REFERENCE_Q);
      expect(snap).not.toBeNull();
      const drops: unknown[] = [];
      const state = replayCommands(createInitialGameState(), snap!.cmds, (d) => drops.push(d));

      expect(drops).toEqual([]);
      expect(state.planets.size).toBe(3);
      expect(state.transfers).toHaveLength(12);

      // Faulty entries on Homeworld (e.g. Space Dock without Metropolis) are highlighted, not dropped
      const hw = state.planets.get('planet-1')!;
      const diag = diagnoseController(new GameController(hw, hw.timeline), hw.startTurn);
      expect(diag.problems.some((p) => p.itemId === 'space_dock' && /Metropolis/i.test(p.detail))).toBe(true);
    },
    15000,
  );

  test('keeps legacy ql_5 -> ql_6 research queued without planet_management and flags missing prerequisite', () => {
    // v2 codes: 90 = ql_5, 91 = ql_6
    const cmds: ReplayCmds = [
      ['qr', 90],
      ['qr', 91],
    ];
    const state = replayCommands(createInitialGameState(), cmds);
    const lane = getGlobalResearchLaneView(state, 1);

    expect(lane.entries.map((e) => e.itemId)).toEqual(['ql_5', 'ql_6']);
    expect(lane.entries[0].invalid).toBe(true);
    expect(lane.entries[0].invalidReason).toMatch(/Planet Management/i);
  });

  test('keeps legacy command_carrier missing new prerequisites and highlights what is missing', () => {
    // v2 code 4 = command_carrier
    const cmds: ReplayCmds = [['q', 0, 4, 1]];
    const drops: unknown[] = [];
    const state = replayCommands(createInitialGameState(), cmds, (d) => drops.push(d));

    expect(drops).toEqual([]);
    const hw = state.planets.get('planet-1')!;
    const ships = getLaneView(hw.timeline!.getStateAtTurn(1)!, 'ship');
    expect(ships.entries.map((e) => e.itemId)).toEqual(['command_carrier']);

    const diag = diagnoseController(new GameController(hw, hw.timeline), 1);
    const carrierProblem = diag.problems.find((p) => p.itemId === 'command_carrier');
    expect(carrierProblem?.detail).toMatch(/Shipyard/i);
    expect(carrierProblem?.detail).toMatch(/Super Capital Ship Research/i);
  });

  test('preserves legacy transfer chains when stock or ship counts fall short and records departure warnings', () => {
    const cmds: ReplayCmds = [
      ['p', { n: 'Colony', st: 2, p: 0, b: [0, 0, 0, 0] }],
      // Ask for 100,000 metal at T2 (Homeworld only has ~30k) -> should NOT drop transfer #1 or #2!
      ['tr', 0, 1, 0, 1, 2, 2, 100000, 0, 0, 0, 0, 0, 0],
      // Follow-up return hop of that same freighter from Colony -> Homeworld at T5
      ['tr', 1, 0, 0, 1, 5, 2, 0, 0, 0, 0, 0, 0, 0],
    ];

    const state = replayCommands(createInitialGameState(), cmds);
    expect(state.planets.size).toBe(2);
    expect(state.transfers).toHaveLength(2);

    const hwT2 = state.planets.get('planet-1')!.timeline!.getStateAtTurn(2)!;
    expect(hwT2.transferWarnings?.['__tr1']).toMatch(/metal/i);
    // Transfer warning does not bleed onto T3
    const hwT3 = state.planets.get('planet-1')!.timeline!.getStateAtTurn(3)!;
    expect(hwT3.transferWarnings).toBeUndefined();
  });

  test('preserves a legacy planet whose expansion departure fails under updated rules', () => {
    const cmds: ReplayCmds = [
      // Invasion costing 5000 soldiers on T1 (Homeworld only starts with 1000)
      ['p', { n: 'Legacy Invaded', st: 5, p: 0, b: [0, 0, 0, 0], tc: 3, tt: 4, sc: 5000, o: 0, d: 1 }],
      ['q', 1, 11, 1], // Farm on the legacy planet
    ];

    const state = replayCommands(createInitialGameState(), cmds);
    expect(state.planets.size).toBe(2);
    const p2 = state.planets.get('planet-2')!;
    const building = getLaneView(p2.timeline!.getStateAtTurn(p2.startTurn)!, 'building');
    expect(building.entries.map((e) => e.itemId)).toEqual(['farm']);
  });
});
