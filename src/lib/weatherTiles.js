/**
 * Weather overlay helpers: whether OpenWeatherMap is set up, and the tile
 * options both weather providers use.
 *
 * Larger, fewer tiles. Leaflet asks for 256-pixel tiles by default. With
 * `tileSize: 512` plus `zoomOffset: -1`, each tile covers four times the
 * area, so a screenful needs roughly a quarter of the requests (rounding
 * at the screen edges makes the real saving a little smaller).
 *   - RainViewer serves real 512-pixel tiles, so radar looks the same.
 *   - OpenWeatherMap only serves 256-pixel tiles; Leaflet stretches each one
 *     to 512, so its overlays are slightly softer. These are coarse weather
 *     fields drawn at 60% opacity, so the softening is hard to notice.
 * `minNativeZoom: 1` keeps the offset from asking for zoom level -1 when the
 * map is zoomed all the way out.
 */

/** The OpenWeatherMap key from runtime-config.json, or '' when none is set. */
export function owmApiKeyFrom(config) {
  const key = config?.owmApiKey
  return typeof key === 'string' ? key.trim() : ''
}

const LARGE_TILES = { tileSize: 512, zoomOffset: -1, minNativeZoom: 1 }

export const OWM_TILE_OPTIONS = { ...LARGE_TILES }

/**
 * RainViewer's free API only has radar up to tile zoom 7; deeper requests
 * return a grey "Zoom Level Not Supported" image instead of radar. With the
 * -1 offset, tile zoom 7 is map zoom 8, so `maxNativeZoom: 8` makes Leaflet
 * stretch the zoom-7 radar when the map is zoomed in further, instead of
 * fetching placeholder images.
 */
export const RAINVIEWER_MAX_TILE_ZOOM = 7
export const RAINVIEWER_TILE_OPTIONS = {
  ...LARGE_TILES,
  maxNativeZoom: RAINVIEWER_MAX_TILE_ZOOM - LARGE_TILES.zoomOffset,
}
