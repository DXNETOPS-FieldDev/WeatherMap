/**
 * Keeping a device popup inside the map. Without a limit, a device with many alarms gets a popup taller than the
 * map: Leaflet pans to its top and the rest hangs off the bottom, and the status banner (drawn above popups) covers
 * the tabs. Measured on a lab Portal 2026-12-23: 802 px popup in a 697 px map, 110 px off the bottom.
 *
 * The fix: the popup body gets a maximum height from the map's height and scrolls inside, and auto-pan keeps the
 * popup's top below the banner.
 */

// Auto-pan padding [x, y]: the top keeps clear of the status banner (top 8 px, about 30 px high).
export const POPUP_PAN_PADDING_TOP_LEFT = [16, 48]
export const POPUP_PAN_PADDING_BOTTOM_RIGHT = [16, 16]
// Everything in the popup that isn't the body: tabs (~37 px), content margins (20), tip (~20), border and slack.
export const POPUP_CHROME_PX = 90
const MIN_BODY_PX = 140

/** Maximum height in px for the popup body in a map `mapHeight` px tall, or null while the size is unknown. */
export function popupBodyMaxHeight(mapHeight) {
  if (typeof mapHeight !== 'number' || !Number.isFinite(mapHeight) || mapHeight < 0) return null
  const room = mapHeight - POPUP_PAN_PADDING_TOP_LEFT[1] - POPUP_PAN_PADDING_BOTTOM_RIGHT[1] - POPUP_CHROME_PX
  return Math.max(MIN_BODY_PX, room)
}
