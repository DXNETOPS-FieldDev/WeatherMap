import { test } from 'node:test'
import assert from 'node:assert/strict'
import { popupBodyMaxHeight, POPUP_PAN_PADDING_TOP_LEFT, POPUP_PAN_PADDING_BOTTOM_RIGHT, POPUP_CHROME_PX } from '../src/lib/popupFit.js'

// Measured on the lab Portal 2026-12-23: in a 697 px map a 10-alarm popup was 802 px tall, ran 110 px past the
// map's bottom edge, and the status banner (top 8 px, about 30 px high) covered its tabs.

test('the popup body leaves room for the tabs, the tip, the banner and the padding', () => {
  const max = popupBodyMaxHeight(697)
  const top = POPUP_PAN_PADDING_TOP_LEFT[1]
  const bottom = POPUP_PAN_PADDING_BOTTOM_RIGHT[1]
  assert.equal(max, 697 - top - bottom - POPUP_CHROME_PX)
  assert.ok(max + top + bottom + POPUP_CHROME_PX <= 697, 'the whole popup fits inside the padded map')
})

test('auto-pan keeps the popup below the status banner', () => {
  assert.ok(POPUP_PAN_PADDING_TOP_LEFT[1] >= 8 + 30 + 4, 'banner top 8 px + height ~30 px + a gap')
})

test('a full-screen map gets a taller popup body', () => {
  assert.ok(popupBodyMaxHeight(1300) > popupBodyMaxHeight(697))
})

test('a very small map still shows a usable, scrolling body', () => {
  assert.equal(popupBodyMaxHeight(250), 140)
  assert.equal(popupBodyMaxHeight(0), 140)
})

test('no size known yet → no limit (Leaflet has not measured the map)', () => {
  for (const v of [undefined, null, NaN, -5, '697']) assert.equal(popupBodyMaxHeight(v), null, String(v))
})
