/**
 * Whether WeatherMap's background refreshes are still working, for the status banner.
 *
 * WeatherMap refreshes devices and alarms itself, so a NOC screen can run without Portal auto-refresh. That
 * also means nothing reloads the page when something goes wrong, and a failed refresh deliberately keeps the
 * last good data on screen. Without a visible signal, a screen could show frozen alarm colours for hours (seen
 * on a lab Portal: with no session the Spectrum proxy answers 404). These helpers decide what the banner says.
 */

// A source counts as failed once it hasn't updated for this many of its intervals, and never sooner than
// FAILED_MIN_MS, so a short interval doesn't turn the banner red over one slow minute.
export const FAILED_INTERVALS = 3
export const FAILED_MIN_MS = 5 * 60_000

/**
 * True when a device refresh should be ignored and the previous devices kept: the map already showed devices
 * and the refresh came back with none. A query answered with a sign-in page instead of data parses as zero
 * devices and would otherwise empty the map. The first load is always shown as it is (an empty group is real).
 */
export function keepPreviousDevices(previousCount, next, firstLoad) {
  return !firstLoad && previousCount > 0 && (!Array.isArray(next) || next.length === 0)
}

/**
 * The banner's state for a list of refresh sources:
 *   sources: [{ name, intervalMs, lastOkAt, lastFailed }]  (lastOkAt in ms, or null if never succeeded)
 *   now: ms
 *
 * Returns { level: 'ok' | 'warn' | 'failed', source, since, updatedAt }:
 *   - failed: not updated for max(FAILED_INTERVALS × interval, FAILED_MIN_MS)
 *   - warn:   its last attempt failed, but not for that long yet
 *   - ok:     otherwise
 * Skipped: a source with intervalMs 0 (not refreshing, so it can't go stale), and a source that has never
 * succeeded. Spectrum is optional, and without it every alarm request fails; counting that as broken would
 * show a red banner on every install without Spectrum. Devices that never load already show an error.
 * The worst source wins;
 * `source` and `since` (its last success, or null) describe it. `updatedAt` is the last success of the most
 * frequently refreshed source (the alarms), or, if nothing refreshes, the oldest successful load.
 */
export function refreshStatus(sources, now) {
  const RANK = { ok: 0, warn: 1, failed: 2 }
  const tracked = sources.filter((s) => s.intervalMs > 0 && s.lastOkAt != null)
  let worst = { level: 'ok', source: null, since: null }
  for (const s of tracked) {
    const age = now - s.lastOkAt
    const level = age > Math.max(FAILED_INTERVALS * s.intervalMs, FAILED_MIN_MS) ? 'failed' : s.lastFailed ? 'warn' : 'ok'
    if (RANK[level] > RANK[worst.level]) worst = { level, source: s.name, since: s.lastOkAt }
  }
  const fastest = [...tracked].sort((a, b) => a.intervalMs - b.intervalMs)[0]
  const loaded = sources.map((s) => s.lastOkAt).filter((t) => t != null)
  const updatedAt = fastest ? fastest.lastOkAt : loaded.length ? Math.min(...loaded) : null
  return { ...worst, updatedAt }
}
