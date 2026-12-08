/**
 * Which map layers are on when WeatherMap loads, and remembering the
 * user's changes.
 *
 * Precedence, lowest to highest:
 *   1. BUILT_IN_DEFAULTS            — Weather Radar and Devices on, the rest off.
 *   2. runtime-config.json
 *      `defaultLayers`              — the administrator's default for everyone.
 *   3. localStorage (STORAGE_KEY)   — this browser's own last choices, saved
 *                                     whenever the user ticks or unticks a layer.
 *
 * Only known layer keys with boolean values are honored at every level, so a
 * typo in runtime-config.json or a stale or hand-edited localStorage value
 * can't break the map. All functions are pure or take their storage as an
 * argument so they can be unit-tested without a browser.
 */

export const STORAGE_KEY = 'weathermap.layers.v1'

// Layer key → the overlay-name prefix Leaflet reports in overlayadd /
// overlayremove events (the label's "(count)" suffix is ignored by prefix match).
export const ENV_LAYER_LABELS = {
  precipitation: 'Precipitation',
  temperature: 'Temperature',
  wind: 'Wind',
  clouds: 'Clouds',
  radar: 'Weather Radar',
  outages: 'Power Outages',
}

export const LAYER_KEYS = [
  ...Object.keys(ENV_LAYER_LABELS),
  'devices',
  'tunnels',
  'appneta',
  'ncmFilter',
]

// Weather Radar rather than Precipitation: radar (RainViewer) is free and
// needs no API key, while Precipitation needs an OpenWeatherMap key that
// WeatherMap no longer ships. Applies when runtime-config.json has no
// `defaultLayers` block, e.g. one restored from an older release.
export const BUILT_IN_DEFAULTS = {
  precipitation: false,
  temperature: false,
  wind: false,
  clouds: false,
  radar: true,
  outages: false,
  devices: true,
  tunnels: false,
  appneta: false,
  ncmFilter: false,
}

/** The subset of `obj` that is a known layer key with a boolean value. */
export function pickLayerFlags(obj) {
  const out = {}
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out
  for (const key of LAYER_KEYS) {
    if (typeof obj[key] === 'boolean') out[key] = obj[key]
  }
  return out
}

/**
 * Initial on/off state for every layer.
 *
 * Tunnels and the Non-Compliant filter only make sense on top of the Devices
 * layer (App.jsx keeps that invariant live); applying it here too means a
 * saved "tunnels on, devices off" can't start in a state the app would
 * immediately undo.
 */
export function resolveInitialLayers(configDefaults, stored) {
  const layers = { ...BUILT_IN_DEFAULTS, ...pickLayerFlags(configDefaults), ...pickLayerFlags(stored) }
  if (layers.tunnels || layers.ncmFilter) layers.devices = true
  return layers
}

/** The layer flags saved in `storage`, or {} if none, unreadable or storage is unavailable. */
export function loadStoredLayers(storage = safeLocalStorage()) {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    return raw ? pickLayerFlags(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

/** Save the layer flags. Returns false (and never throws) if storage is blocked or full. */
export function saveStoredLayers(layers, storage = safeLocalStorage()) {
  try {
    if (!storage) return false
    storage.setItem(STORAGE_KEY, JSON.stringify(pickLayerFlags(layers)))
    return true
  } catch {
    return false
  }
}

/** Forget this browser's saved choices, so the configured defaults apply again. */
export function clearStoredLayers(storage = safeLocalStorage()) {
  try {
    storage?.removeItem(STORAGE_KEY)
  } catch {
    // nothing to clear
  }
}

// Reading window.localStorage itself can throw (blocked third-party storage
// in an iframe), so even obtaining the handle is guarded.
function safeLocalStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}
