/**
 * The time window the device metrics (CPU, memory, availability) are
 * queried for.
 *
 * The Portal puts the dashboard's time range in WeatherMap's URL as
 * `startTime` / `endTime` (epoch seconds, rounded to the minute) when the
 * page loads, and WeatherMap refreshes devices in the background without
 * reloading. Re-sending the same window would return the same numbers
 * forever, so:
 *
 *   - a window that ended at about load time (a "last hour" view) is a live
 *     window: each refresh moves it forward to now, keeping its length;
 *   - a window that ended earlier is a fixed historical view and is sent
 *     unchanged.
 *
 * "About load time" allows LIVE_WINDOW_TOLERANCE_S either side, for the
 * Portal's rounding. Milliseconds are accepted too, in case another Portal
 * version sends them; whichever unit arrives is the unit sent back.
 */
export const LIVE_WINDOW_TOLERANCE_S = 300

/**
 * Returns a function `(nowMs = Date.now()) => ({ startTime, endTime })`
 * giving the window to query at time `nowMs`.
 */
export function makeTimeWindow(startTime, endTime, loadedAtMs = Date.now()) {
  const start = Number(startTime)
  const end = Number(endTime)
  const fixed = () => ({ startTime, endTime })
  if (!startTime || !endTime || !Number.isFinite(start) || !Number.isFinite(end)) return fixed

  const msPerUnit = end > 1e12 ? 1 : 1000 // milliseconds or seconds
  const loadedAt = loadedAtMs / msPerUnit
  const toleranceUnits = (LIVE_WINDOW_TOLERANCE_S * 1000) / msPerUnit
  if (Math.abs(loadedAt - end) > toleranceUnits) return fixed

  return (nowMs = Date.now()) => {
    const shift = Math.max(0, Math.floor((nowMs - loadedAtMs) / msPerUnit))
    return { startTime: String(start + shift), endTime: String(end + shift) }
  }
}
