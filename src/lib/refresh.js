/**
 * Refresh interval from runtime-config.json, made safe to hand to setInterval.
 *
 *   - missing or not a number → `fallback` (so a runtime-config.json restored
 *     from an older release, which lacks the key, still refreshes)
 *   - 0                       → 0, meaning "don't refresh" (load once)
 *   - anything else           → at least MIN_REFRESH_MS, so a typo like `60`
 *     (meant as seconds) can't hammer Performance Center or Spectrum
 */
export const MIN_REFRESH_MS = 10000

export function refreshIntervalMs(value, fallback) {
  if (value === 0) return 0
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return Math.max(value, MIN_REFRESH_MS)
}
