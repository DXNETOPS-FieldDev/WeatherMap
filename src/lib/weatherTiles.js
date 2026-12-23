/**
 * Weather overlay helpers. (Same file as on main, where it also holds the 512px tile options; only the key
 * helper is ported to the Thresholds variant.)
 */

/** The OpenWeatherMap key from runtime-config.json, or '' when none is set. */
export function owmApiKeyFrom(config) {
  const key = config?.owmApiKey
  return typeof key === 'string' ? key.trim() : ''
}
