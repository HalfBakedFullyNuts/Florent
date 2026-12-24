import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createInitialGameState } from '../../game/gameState';
import { GameController } from '../../game/commands';
import {
  BUILD_LOG_ENABLED,
  BUILD_LOG_ENDPOINT,
  buildLogPayload,
  resetBuildLogDedupe,
  submitBuildLog,
} from '../client';

function createQualifyingState() {
  const state = createInitialGameState();
  const home = state.planets.get('planet-1')!;
  const controller = new GameController(home, home.timeline!);
  // Queue a launch site + scout so the plan produces a ship beyond starters
  controller.queueItem(1, 'launch_site', 1);
  controller.queueItem(1, 'scout', 1);
  return state;
}

describe('buildlog client', () => {
  beforeEach(() => {
    resetBuildLogDedupe();
  });

  it('is paused by default and sends no network requests', async () => {
    const fetchMock = vi.fn();
    const state = createQualifyingState();

    expect(BUILD_LOG_ENABLED).toBe(false);
    const sent = await submitBuildLog(state, 'b3.paused', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowLocalhost: true,
    });
    expect(sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips non-qualifying empty plans', async () => {
    const fetchMock = vi.fn();
    const state = createInitialGameState();

    expect(buildLogPayload(state, 'b3.empty')).toBeNull();
    const sent = await submitBuildLog(state, 'b3.empty', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowLocalhost: true,
      forceEnabled: true,
    });
    expect(sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a single text/plain keepalive POST and deduplicates identical submissions', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const state = createQualifyingState();

    const first = await submitBuildLog(state, 'b3.testcode', {
      name: 'Fast Scout',
      author: 'Commander',
      appVersion: '0.2.101',
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowLocalhost: true,
      forceEnabled: true,
    });
    expect(first).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(BUILD_LOG_ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=UTF-8' });

    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      code: 'b3.testcode',
      name: 'Fast Scout',
      author: 'Commander',
      appVersion: '0.2.101',
    });
    expect(body.id).toMatch(/^[0-9a-f]{1,16}$/);
    expect(body.metrics.qualifies).toBe(true);
    expect('country' in body).toBe(false);

    // Same code + metadata is deduplicated
    const second = await submitBuildLog(state, 'b3.testcode', {
      name: 'Fast Scout',
      author: 'Commander',
      appVersion: '0.2.101',
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowLocalhost: true,
      forceEnabled: true,
    });
    expect(second).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails silently when the network request rejects', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    const state = createQualifyingState();

    const sent = await submitBuildLog(state, 'b3.offline', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      allowLocalhost: true,
      forceEnabled: true,
    });
    expect(sent).toBe(false);
  });
});
