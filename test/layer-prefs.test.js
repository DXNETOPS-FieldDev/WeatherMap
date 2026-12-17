import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILT_IN_DEFAULTS,
  LEGACY_STORAGE_KEY,
  clearStoredLayers,
  loadStoredLayers,
  pickLayerFlags,
  resolveInitialLayers,
  saveStoredLayers,
  storageKeyFor,
} from '../src/lib/layerPrefs.js'

const KEY = storageKeyFor('/pc/apps/user/WeatherMap/index.html', '7232')

function fakeStorage(initial = {}) {
  const data = { ...initial }
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v) },
    removeItem: (k) => { delete data[k] },
  }
}

test('with no config and nothing stored, the built-in defaults apply', () => {
  assert.deepEqual(resolveInitialLayers(undefined, {}), BUILT_IN_DEFAULTS)
})

test('config defaults override built-ins; stored choices override config', () => {
  const layers = resolveInitialLayers(
    { appneta: true, precipitation: false, radar: true },
    { radar: false, wind: true },
  )
  assert.equal(layers.appneta, true)
  assert.equal(layers.precipitation, false)
  assert.equal(layers.radar, false)
  assert.equal(layers.wind, true)
})

test('unknown keys and non-boolean values are ignored', () => {
  assert.deepEqual(pickLayerFlags({ appneta: 'yes', bogus: true, wind: 1, clouds: true }), { clouds: true })
  assert.deepEqual(pickLayerFlags(null), {})
  assert.deepEqual(pickLayerFlags([true]), {})
})

test('tunnels or the non-compliant filter force Devices on', () => {
  assert.equal(resolveInitialLayers({}, { tunnels: true, devices: false }).devices, true)
  assert.equal(resolveInitialLayers({}, { ncmFilter: true, devices: false }).devices, true)
  assert.equal(resolveInitialLayers({}, { devices: false }).devices, false)
})

test('save then load round-trips only the known flags', () => {
  const s = fakeStorage()
  assert.equal(saveStoredLayers({ appneta: true, tunnels: false, junk: 5 }, s, KEY), true)
  assert.deepEqual(JSON.parse(s.data[KEY]), { appneta: true, tunnels: false })
  assert.deepEqual(loadStoredLayers(s, KEY), { appneta: true, tunnels: false })
})

test('corrupt or missing stored data loads as empty', () => {
  assert.deepEqual(loadStoredLayers(fakeStorage({ [KEY]: '{not json' }), KEY), {})
  assert.deepEqual(loadStoredLayers(fakeStorage(), KEY), {})
  assert.deepEqual(loadStoredLayers(null), {})
})

test('blocked storage never throws', () => {
  const blocked = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
    removeItem() { throw new Error('denied') },
  }
  assert.deepEqual(loadStoredLayers(blocked), {})
  assert.equal(saveStoredLayers({ appneta: true }, blocked), false)
  assert.doesNotThrow(() => clearStoredLayers(blocked))
})

test('clearing returns to the configured defaults', () => {
  const s = fakeStorage()
  saveStoredLayers({ appneta: true }, s, KEY)
  clearStoredLayers(s, KEY)
  assert.deepEqual(loadStoredLayers(s, KEY), {})
})

test('the key is per install folder and group', () => {
  assert.equal(KEY, 'weathermap.layers.v1:/pc/apps/user/WeatherMap/:7232')
  const thresholds = storageKeyFor('/pc/apps/user/WeatherMap-Thresholds/index.html', '7232')
  const otherGroup = storageKeyFor('/pc/apps/user/WeatherMap/index.html', '1')
  assert.notEqual(thresholds, KEY)
  assert.notEqual(otherGroup, KEY)
  assert.equal(storageKeyFor('/pc/apps/user/WeatherMap/', '7232'), KEY) // no file name
  assert.equal(storageKeyFor(undefined, null), 'weathermap.layers.v1:/:')
})

test('installs and groups no longer overwrite each other', () => {
  const s = fakeStorage()
  const beta = storageKeyFor('/pc/apps/user/WeatherMap-Beta/index.html', '7232')
  saveStoredLayers({ radar: false }, s, KEY)
  saveStoredLayers({ radar: true, tunnels: true }, s, beta)
  assert.deepEqual(loadStoredLayers(s, KEY), { radar: false })
  assert.deepEqual(loadStoredLayers(s, beta), { radar: true, tunnels: true })
})

test('choices saved under the old shared key move to the first install that loads', () => {
  const s = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify({ outages: true }) })
  assert.deepEqual(loadStoredLayers(s, KEY), { outages: true })
  assert.equal(s.data[LEGACY_STORAGE_KEY], undefined)
  assert.equal(s.data[KEY], JSON.stringify({ outages: true }))
  const beta = storageKeyFor('/pc/apps/user/WeatherMap-Beta/index.html', '7232')
  assert.deepEqual(loadStoredLayers(s, beta), {}) // already moved
})

test('an existing per-install value wins over the old shared key, which is left alone', () => {
  const s = fakeStorage({
    [LEGACY_STORAGE_KEY]: JSON.stringify({ outages: true }),
    [KEY]: JSON.stringify({ outages: false }),
  })
  assert.deepEqual(loadStoredLayers(s, KEY), { outages: false })
  assert.ok(LEGACY_STORAGE_KEY in s.data)
})

test('Reset after the move does not bring the old choices back', () => {
  const s = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify({ outages: true }) })
  loadStoredLayers(s, KEY)
  clearStoredLayers(s, KEY)
  assert.deepEqual(loadStoredLayers(s, KEY), {})
})

// Since their checkboxes also decide whether device popups show their warnings (2026-12-17), Power Outages and
// Wildfires start ON: off by default would hide every outage and wildfire warning from a new user.
test('Power Outages and Wildfires start on, so popup warnings show out of the box', () => {
  assert.equal(BUILT_IN_DEFAULTS.outages, true)
  assert.equal(BUILT_IN_DEFAULTS.wildfires, true)
  assert.equal(resolveInitialLayers(undefined, {}).outages, true)
  assert.equal(resolveInitialLayers(undefined, {}).wildfires, true)
})

test('Wildfires is a remembered layer: settable in config, saved per browser', () => {
  assert.equal(resolveInitialLayers({ wildfires: false }, {}).wildfires, false)
  assert.equal(resolveInitialLayers({ wildfires: true }, {}).wildfires, true)
  assert.equal(resolveInitialLayers({ wildfires: true }, { wildfires: false }).wildfires, false)
  const s = fakeStorage()
  saveStoredLayers({ wildfires: true }, s, KEY)
  assert.deepEqual(loadStoredLayers(s, KEY), { wildfires: true })
})

test('the shipped runtime-config.json lists every layer key in defaultLayers', async () => {
  const { readFile } = await import('node:fs/promises')
  const { LAYER_KEYS } = await import('../src/lib/layerPrefs.js')
  const cfg = JSON.parse(await readFile(new URL('../public/runtime-config.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(cfg.defaultLayers).sort(), [...LAYER_KEYS].sort())
})
