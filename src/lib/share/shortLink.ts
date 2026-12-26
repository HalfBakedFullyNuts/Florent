/**
 * Client for Florent's Lupus-backed short-link store (/v1/short).
 *
 * - POST /v1/short stores an encoded build snapshot and returns a 10-char content-addressed ID.
 * - GET /v1/short/:id resolves an ID back to its encoded build snapshot.
 * - Falls back cleanly (never throws) so sharing still works offline via full #q= URLs.
 */

export const SHORT_LINK_ENDPOINT =
  process.env.NEXT_PUBLIC_SHORT_LINK_URL || 'https://91.107.193.134/v1/short';

export const SHORT_LINK_ID_PATTERN = /^[A-Za-z0-9_-]{6,16}$/;

const CREATE_TIMEOUT_MS = 3500;
const FETCH_TIMEOUT_MS = 5000;

export interface ShortLinkClientOptions {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Allow POSTing from localhost (used in tests or custom local servers). */
  allowLocalhost?: boolean;
}

export type CreateShortLinkResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'localhost' | 'invalid' | 'network' | 'server' };

export type FetchShortLinkResult =
  | { ok: true; id: string; code: string }
  | { ok: false; reason: 'invalid' | 'not_found' | 'network' };

const encodedToIdCache = new Map<string, string>();
const idToEncodedCache = new Map<string, string>();

export function isValidShortLinkId(id: string): boolean {
  return SHORT_LINK_ID_PATTERN.test(id);
}

export function getCachedShortLinkId(encoded: string): string | null {
  return encodedToIdCache.get(encoded) ?? null;
}

export function resetShortLinkCaches(): void {
  encodedToIdCache.clear();
  idToEncodedCache.clear();
}

function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function normalizeEndpoint(endpoint?: string): string {
  return (endpoint || SHORT_LINK_ENDPOINT).replace(/\/+$/, '');
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchFn(url, controller ? { ...init, signal: controller.signal } : init);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Store an encoded build snapshot on Lupus and return its short ID.
 * Uses a CORS simple POST (text/plain JSON) to avoid preflight latency.
 */
export async function createShortLink(
  encoded: string,
  options: ShortLinkClientOptions = {},
): Promise<CreateShortLinkResult> {
  const code = encoded.trim();
  if (!code) return { ok: false, reason: 'invalid' };

  const cachedId = encodedToIdCache.get(code);
  if (cachedId) return { ok: true, id: cachedId };

  const hasCustomEndpoint = Boolean(options.endpoint || process.env.NEXT_PUBLIC_SHORT_LINK_URL);
  if (!options.allowLocalhost && !options.fetchImpl && !hasCustomEndpoint && isLocalhostRuntime()) {
    return { ok: false, reason: 'localhost' };
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return { ok: false, reason: 'network' };

  try {
    const res = await fetchWithTimeout(
      fetchFn,
      normalizeEndpoint(options.endpoint),
      {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ code }),
      },
      options.timeoutMs ?? CREATE_TIMEOUT_MS,
    );

    if (!res.ok) {
      return { ok: false, reason: 'server' };
    }

    const data = (await res.json()) as { id?: unknown };
    if (typeof data?.id !== 'string' || !SHORT_LINK_ID_PATTERN.test(data.id)) {
      return { ok: false, reason: 'server' };
    }

    encodedToIdCache.set(code, data.id);
    idToEncodedCache.set(data.id, code);
    return { ok: true, id: data.id };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/**
 * Resolve a short link ID from Lupus back to its encoded build snapshot.
 */
export async function fetchShortLink(
  rawId: string,
  options: ShortLinkClientOptions = {},
): Promise<FetchShortLinkResult> {
  const id = rawId.trim();
  if (!SHORT_LINK_ID_PATTERN.test(id)) {
    return { ok: false, reason: 'invalid' };
  }

  const cachedCode = idToEncodedCache.get(id);
  if (cachedCode) {
    return { ok: true, id, code: cachedCode };
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return { ok: false, reason: 'network' };

  try {
    const res = await fetchWithTimeout(
      fetchFn,
      `${normalizeEndpoint(options.endpoint)}/${encodeURIComponent(id)}`,
      {
        method: 'GET',
        mode: 'cors',
      },
      options.timeoutMs ?? FETCH_TIMEOUT_MS,
    );

    if (res.status === 404) {
      return { ok: false, reason: 'not_found' };
    }
    if (!res.ok) {
      return { ok: false, reason: 'network' };
    }

    const data = (await res.json()) as { code?: unknown };
    if (typeof data?.code !== 'string' || data.code.trim().length === 0) {
      return { ok: false, reason: 'network' };
    }

    const code = data.code.trim();
    idToEncodedCache.set(id, code);
    encodedToIdCache.set(code, id);
    return { ok: true, id, code };
  } catch {
    return { ok: false, reason: 'network' };
  }
}
