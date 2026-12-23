/**
 * Stable identity for a build list, derived from its encoded code.
 * FNV-1a over the code string, same family as the saves "shared" record id.
 */
export function hashEncodedCode(encoded: string): string {
  let hash = 2166136261;
  for (let i = 0; i < encoded.length; i++) {
    hash ^= encoded.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}
