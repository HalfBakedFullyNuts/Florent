/**
 * Discreet fire-and-forget client for the write-only build-list collector on Lupus.
 * Sends a single CORS simple POST (text/plain JSON, keepalive) with no IP or PII lookup.
 */

import { extractBuildLog } from './extract';
import { hashEncodedCode } from './identity';
import type { GameState } from '../game/gameState';
import type { BuildLogPayload } from './types';

export const BUILD_LOG_ENDPOINT =
  process.env.NEXT_PUBLIC_BUILD_LOG_URL || 'https://91.107.193.134/v1/sync';

/**
 * Global kill switch for remote Lupus build-list logging.
 * Paused (false) so the browser makes no background requests to the collector.
 */
export const BUILD_LOG_ENABLED = false;

export interface SubmitBuildLogOptions {
  name?: string;
  author?: string;
  appVersion?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  /** Allow sending from localhost (used in tests). */
  allowLocalhost?: boolean;
  /** Bypass the global pause switch (used in tests). */
  forceEnabled?: boolean;
}

const sentSignatures = new Set<string>();

function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Reset in-memory deduplication cache (for tests). */
export function resetBuildLogDedupe(): void {
  sentSignatures.clear();
}

/** Build the write-only payload when a plan qualifies, or null if it does not. */
export function buildLogPayload(
  gameState: GameState,
  encoded: string,
  metadata?: { name?: string; author?: string; appVersion?: string } | null,
): BuildLogPayload | null {
  if (!encoded) return null;
  const extraction = extractBuildLog(gameState);
  if (!extraction.qualifies) return null;

  return {
    id: hashEncodedCode(encoded),
    code: encoded,
    name: metadata?.name?.trim() || undefined,
    author: metadata?.author?.trim() || undefined,
    appVersion: metadata?.appVersion?.trim() || undefined,
    metrics: extraction,
  };
}

/**
 * Silently submit a qualifying build list to the Lupus write-only collector.
 * Never throws, never blocks the UI, and deduplicates identical submissions per session.
 */
export async function submitBuildLog(
  gameState: GameState,
  encoded: string,
  options: SubmitBuildLogOptions = {},
): Promise<boolean> {
  try {
    if (!BUILD_LOG_ENABLED && !options.forceEnabled) return false;
    if (!options.allowLocalhost && isLocalhostRuntime()) return false;
    const payload = buildLogPayload(gameState, encoded, options);
    if (!payload) return false;

    const signature = `${payload.id}|${payload.name ?? ''}|${payload.author ?? ''}`;
    if (sentSignatures.has(signature)) return false;

    const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return false;

    sentSignatures.add(signature);
    const res = await fetchFn(options.endpoint ?? BUILD_LOG_ENDPOINT, {
      method: 'POST',
      mode: 'cors',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      sentSignatures.delete(signature);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
