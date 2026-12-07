import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILT_IN_DEFAULTS,
  STORAGE_KEY,
  clearStoredLayers,
  loadStoredLayers,
  pickLayerFlags,
  resolveInitialLayers,
  saveStoredLayers,
} from '../src/lib/layerPrefs.js'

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
  assert.equal(saveStoredLayers({ appneta: true, tunnels: false, junk: 5 }, s), true)
  assert.deepEqual(JSON.parse(s.data[STORAGE_KEY]), { appneta: true, tunnels: false })
  assert.deepEqual(loadStoredLayers(s), { appneta: true, tunnels: false })
})

test('corrupt or missing stored data loads as empty', () => {
  assert.deepEqual(loadStoredLayers(fakeStorage({ [STORAGE_KEY]: '{not json' })), {})
  assert.deepEqual(loadStoredLayers(fakeStorage()), {})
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
  saveStoredLayers({ appneta: true }, s)
  clearStoredLayers(s)
  assert.deepEqual(loadStoredLayers(s), {})
})
