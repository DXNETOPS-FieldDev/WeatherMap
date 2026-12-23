import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PopupViewMemory } from '../src/lib/popupView.js'

// Leaflet's events, in the order they arrive:
//   open a popup that needs room:  popupopen, autopanstart (view still the old one), moveend
//   close it:                      popupclose  (then, a moment later, settleClose())
//   click straight to another:     popupclose, popupopen (same tick), possibly autopanstart, moveend
const A = { center: [39.8, -98.6], zoom: 4 }
const B = { center: [62.0, -60.0], zoom: 4 }

test('a popup that panned the map: closing it returns to the view from before', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A); m.moveEnd()
  m.popupClose()
  assert.deepEqual(m.settleClose(), A)
  assert.equal(m.settleClose(), null, 'only once')
})

test('a popup that did not pan the map: nothing to restore', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.popupClose()
  assert.equal(m.settleClose(), null)
})

test('the user dragged or zoomed while the popup was open: leave their view alone', () => {
  for (const userMove of ['drag', 'zoom']) {
    const m = new PopupViewMemory()
    m.popupOpen(); m.autopanStart(A); m.moveEnd()
    m.userMove(userMove)
    m.popupClose()
    assert.equal(m.settleClose(), null, userMove)
  }
})

test('moves made by the auto-pan itself do not count as the user moving', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A)
  m.userMove('zoom')          // a zoomstart during the auto-pan's own animation
  m.moveEnd()
  m.popupClose()
  assert.deepEqual(m.settleClose(), A)
})

test('a second auto-pan (switching to a longer tab) keeps the first view', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A); m.moveEnd()
  m.autopanStart(B); m.moveEnd()
  m.popupClose()
  assert.deepEqual(m.settleClose(), A)
})

test('clicking straight to another device does not snap back in between; the final close does', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A); m.moveEnd()
  m.popupClose(); m.popupOpen()             // same tick: Leaflet closes one popup and opens the next
  assert.equal(m.settleClose(), null, 'a popup is open again')
  m.autopanStart(B); m.moveEnd()
  m.popupClose()
  assert.deepEqual(m.settleClose(), A, 'back to the view before the first popup')
})

test('a new popup session after a restore starts fresh', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A); m.moveEnd(); m.popupClose(); m.settleClose()
  m.popupOpen(); m.autopanStart(B); m.moveEnd(); m.popupClose()
  assert.deepEqual(m.settleClose(), B)
})

test('reset clears everything (the user pressed "show all devices")', () => {
  const m = new PopupViewMemory()
  m.popupOpen(); m.autopanStart(A); m.moveEnd()
  m.reset()
  m.popupClose()
  assert.equal(m.settleClose(), null)
})
