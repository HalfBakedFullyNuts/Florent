import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createShortLink,
  fetchShortLink,
  getCachedShortLinkId,
  isValidShortLinkId,
  resetShortLinkCaches,
} from '../shortLink';

describe('shortLink client', () => {
  afterEach(() => {
    resetShortLinkCaches();
    vi.restoreAllMocks();
  });

  test('validates short link IDs strictly', () => {
    expect(isValidShortLinkId('1Le1MvEghg')).toBe(true);
    expect(isValidShortLinkId('abc_12-XYZ')).toBe(true);
    expect(isValidShortLinkId('short')).toBe(false); // < 6 chars
    expect(isValidShortLinkId('a'.repeat(17))).toBe(false); // > 16 chars
    expect(isValidShortLinkId('bad/id123')).toBe(false);
    expect(isValidShortLinkId('bad id 12')).toBe(false);
  });

  test('skips POST on localhost when no custom endpoint or fetch override is provided', async () => {
    const res = await createShortLink('q4.BAMJSG9tZXdvcmxk');
    expect(res).toEqual({ ok: false, reason: 'localhost' });
  });

  test('rejects empty payload without calling fetch', async () => {
    const fetchImpl = vi.fn();
    const res = await createShortLink('   ', { fetchImpl });
    expect(res).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('creates a short link via text/plain CORS POST and caches both directions', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: '1Le1MvEghg' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const code = 'q4.BAMJSG9tZXdvcmxkHEAosOo';
    const created = await createShortLink(code, {
      endpoint: 'https://91.107.193.134/v1/short/',
      fetchImpl,
    });

    expect(created).toEqual({ ok: true, id: '1Le1MvEghg' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://91.107.193.134/v1/short');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=UTF-8' });
    expect(init.body).toBe(JSON.stringify({ code }));

    // Cache hit on second create
    expect(getCachedShortLinkId(code)).toBe('1Le1MvEghg');
    const cachedCreate = await createShortLink(code, { fetchImpl });
    expect(cachedCreate).toEqual({ ok: true, id: '1Le1MvEghg' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Cache hit on reverse fetchShortLink
    const cachedFetch = await fetchShortLink('1Le1MvEghg', { fetchImpl });
    expect(cachedFetch).toEqual({ ok: true, id: '1Le1MvEghg', code });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('returns server error on non-2xx or malformed response body', async () => {
    const res500 = await createShortLink('q4.TEST', {
      fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 500 })),
    });
    expect(res500).toEqual({ ok: false, reason: 'server' });

    const resBadId = await createShortLink('q4.TEST2', {
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ id: '../evil' }), { status: 200 }),
      ),
    });
    expect(resBadId).toEqual({ ok: false, reason: 'server' });
  });

  test('returns network error when fetch throws', async () => {
    const res = await createShortLink('q4.OFFLINE', {
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    });
    expect(res).toEqual({ ok: false, reason: 'network' });
  });

  test('resolves a short link via GET and caches it', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'AbCdEf1234', code: 'q4.DECODED' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const resolved = await fetchShortLink('AbCdEf1234', {
      endpoint: 'https://91.107.193.134/v1/short',
      fetchImpl,
    });
    expect(resolved).toEqual({ ok: true, id: 'AbCdEf1234', code: 'q4.DECODED' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://91.107.193.134/v1/short/AbCdEf1234',
      expect.objectContaining({ method: 'GET', mode: 'cors' }),
    );

    // Subsequent fetch uses cache
    const second = await fetchShortLink('AbCdEf1234', { fetchImpl });
    expect(second).toEqual({ ok: true, id: 'AbCdEf1234', code: 'q4.DECODED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('handles invalid ID, 404, and network errors on fetchShortLink', async () => {
    const fetchImpl = vi.fn();
    expect(await fetchShortLink('bad!', { fetchImpl })).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();

    expect(
      await fetchShortLink('missing123', {
        fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 404 })),
      }),
    ).toEqual({ ok: false, reason: 'not_found' });

    expect(
      await fetchShortLink('server500x', {
        fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 503 })),
      }),
    ).toEqual({ ok: false, reason: 'network' });

    expect(
      await fetchShortLink('offline123', {
        fetchImpl: vi.fn().mockRejectedValue(new Error('Network down')),
      }),
    ).toEqual({ ok: false, reason: 'network' });
  });
});
