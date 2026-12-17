/**
 * Which map layers are on when WeatherMap loads, and remembering the
 * user's changes.
 *
 * Precedence, lowest to highest:
 *   1. BUILT_IN_DEFAULTS            — Weather Radar, Power Outages, Wildfires and
 *                                     Devices on, the rest off.
 *   2. runtime-config.json
 *      `defaultLayers`              — the administrator's default for everyone.
 *   3. localStorage                 — this browser's own last choices, saved
 *                                     whenever the user ticks or unticks a layer,
 *                                     under a key per install and group (see
 *                                     storageKeyFor).
 *
 * Only known layer keys with boolean values are honored at every level, so a
 * typo in runtime-config.json or a stale or hand-edited localStorage value
 * can't break the map. All functions are pure or take their storage as an
 * argument so they can be unit-tested without a browser.
 */

// Before v1.1.6 shipped, every WeatherMap on a Portal saved to this one
// key, so the Thresholds and Beta copies and every group's dashboard
// overwrote each other's choices. It's now only read once, to carry a
// browser's existing choices over (see loadStoredLayers).
export const LEGACY_STORAGE_KEY = 'weathermap.layers.v1'

/**
 * The localStorage key for one WeatherMap install showing one group, e.g.
 * `weathermap.layers.v1:/pc/apps/user/WeatherMap/:7232`.
 *
 * The folder comes from the page's path (everything up to the last `/`), so
 * each install — WeatherMap, WeatherMap-Thresholds, a Beta copy — keeps its
 * own choices. The group is the App View's `id` URL parameter, so dashboards
 * for different groups do too. Dashboards showing the same group from the
 * same install share one setting; nothing in WeatherMap's URL tells them apart.
 */
export function storageKeyFor(pathname, groupId) {
  const path = typeof pathname === 'string' ? pathname : ''
  const folder = path.slice(0, path.lastIndexOf('/') + 1) || '/'
  return `${LEGACY_STORAGE_KEY}:${folder}:${groupId ?? ''}`
}

// Layer key → the overlay-name prefix Leaflet reports in overlayadd /
// overlayremove events (the label's "(count)" suffix is ignored by prefix match).
export const ENV_LAYER_LABELS = {
  precipitation: 'Precipitation',
  temperature: 'Temperature',
  wind: 'Wind',
  clouds: 'Clouds',
  radar: 'Weather Radar',
  outages: 'Power Outages',
  wildfires: 'Wildfires',
  ispOutages: 'ISP Outages',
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
  // On: these two checkboxes also decide whether device popups show their warnings,
  // so off would hide every power-outage and wildfire warning from a new user.
  outages: true,
  wildfires: true,
  devices: true,
  tunnels: false,
  appneta: false,
  ncmFilter: false,
  // Offered only when runtime-config.json `ispOutages` is configured, so on by default there.
  ispOutages: true,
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

/**
 * The layer flags saved under `key`, or {} if none, unreadable or storage is
 * unavailable.
 *
 * If nothing is saved under `key` yet but the pre-1.1.6 shared key holds
 * choices, they're moved to `key`: the first WeatherMap this browser opens
 * after the upgrade keeps the user's choices, and the others start from
 * their defaults. Moved rather than copied, so Reset to defaults can't be
 * undone by the old value being picked up again on the next load.
 */
export function loadStoredLayers(storage = safeLocalStorage(), key = currentStorageKey()) {
  try {
    if (!storage) return {}
    let raw = storage.getItem(key)
    if (raw == null && key !== LEGACY_STORAGE_KEY) {
      const legacy = storage.getItem(LEGACY_STORAGE_KEY)
      if (legacy != null) {
        storage.setItem(key, legacy)
        storage.removeItem(LEGACY_STORAGE_KEY)
        raw = legacy
      }
    }
    return raw ? pickLayerFlags(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

/** Save the layer flags. Returns false (and never throws) if storage is blocked or full. */
export function saveStoredLayers(layers, storage = safeLocalStorage(), key = currentStorageKey()) {
  try {
    if (!storage) return false
    storage.setItem(key, JSON.stringify(pickLayerFlags(layers)))
    return true
  } catch {
    return false
  }
}

/** Forget this browser's saved choices, so the configured defaults apply again. */
export function clearStoredLayers(storage = safeLocalStorage(), key = currentStorageKey()) {
  try {
    storage?.removeItem(key)
  } catch {
    // nothing to clear
  }
}

// The key for the page WeatherMap is running in.
function currentStorageKey() {
  if (typeof window === 'undefined') return storageKeyFor('/', '')
  return storageKeyFor(window.location.pathname, new URLSearchParams(window.location.search).get('id'))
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
