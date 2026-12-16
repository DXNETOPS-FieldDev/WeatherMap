import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MIN_REFRESH_MS, refreshIntervalMs } from '../src/lib/refresh.js'
import {
  OWM_TILE_OPTIONS,
  RAINVIEWER_MAX_TILE_ZOOM,
  RAINVIEWER_TILE_OPTIONS,
  owmApiKeyFrom,
} from '../src/lib/weatherTiles.js'
import { BUILT_IN_DEFAULTS } from '../src/lib/layerPrefs.js'

test('no OpenWeatherMap key unless a non-blank string is configured', () => {
  assert.equal(owmApiKeyFrom({ owmApiKey: '' }), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: '   ' }), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: null }), '')
  assert.equal(owmApiKeyFrom({}), '')
  assert.equal(owmApiKeyFrom(undefined), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: ' abc123 ' }), 'abc123')
})

test('weather tiles are 512px, one zoom level up, never below zoom 0', () => {
  for (const o of [OWM_TILE_OPTIONS, RAINVIEWER_TILE_OPTIONS]) {
    assert.equal(o.tileSize, 512)
    assert.equal(o.zoomOffset, -1)
    assert.ok(o.minNativeZoom + o.zoomOffset >= 0)
  }
})

test('radar never asks RainViewer for tiles past its zoom limit', () => {
  const deepestTileZoom = RAINVIEWER_TILE_OPTIONS.maxNativeZoom + RAINVIEWER_TILE_OPTIONS.zoomOffset
  assert.equal(deepestTileZoom, RAINVIEWER_MAX_TILE_ZOOM)
})

test('Weather Radar, not Precipitation, is on by default', () => {
  assert.equal(BUILT_IN_DEFAULTS.radar, true)
  assert.equal(BUILT_IN_DEFAULTS.precipitation, false)
})

test('refresh intervals: missing → fallback, 0 → off, too small → clamped', () => {
  assert.equal(refreshIntervalMs(undefined, 60000), 60000)
  assert.equal(refreshIntervalMs('60000', 60000), 60000)
  assert.equal(refreshIntervalMs(-5, 60000), 60000)
  assert.equal(refreshIntervalMs(NaN, 60000), 60000)
  assert.equal(refreshIntervalMs(0, 60000), 0)
  assert.equal(refreshIntervalMs(60, 60000), MIN_REFRESH_MS)
  assert.equal(refreshIntervalMs(120000, 60000), 120000)
})
