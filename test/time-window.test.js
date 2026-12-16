import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIVE_WINDOW_TOLERANCE_S, makeTimeWindow } from '../src/lib/timeWindow.js'

// From a real Portal "last hour" dashboard: epoch seconds, rounded to the minute.
const START = '1796819100'
const END = '1796822700' // 2026-12-09 13:25 UTC
const END_MS = Number(END) * 1000

test('a last-hour window moves forward to now, keeping its length', () => {
  const loadedAt = END_MS + 20_000 // map loaded 20 s after the rounded end
  const win = makeTimeWindow(START, END, loadedAt)
  assert.deepEqual(win(loadedAt), { startTime: START, endTime: END })
  const later = win(loadedAt + 5 * 60_000)
  assert.equal(later.startTime, String(Number(START) + 300))
  assert.equal(later.endTime, String(Number(END) + 300))
  assert.equal(Number(later.endTime) - Number(later.startTime), 3600)
})

test('a window ending within the tolerance of load time counts as live', () => {
  const loadedAt = END_MS + (LIVE_WINDOW_TOLERANCE_S - 1) * 1000
  assert.notEqual(makeTimeWindow(START, END, loadedAt)(loadedAt + 60_000).endTime, END)
})

test('a historical window stays fixed', () => {
  const loadedAt = END_MS + 24 * 3600_000 // yesterday's window, opened today
  const win = makeTimeWindow(START, END, loadedAt)
  assert.deepEqual(win(loadedAt + 3600_000), { startTime: START, endTime: END })
})

test('millisecond times are handled and returned in milliseconds', () => {
  const s = String(Number(START) * 1000)
  const e = String(END_MS)
  const win = makeTimeWindow(s, e, END_MS)
  assert.deepEqual(win(END_MS + 60_000), { startTime: String(Number(s) + 60_000), endTime: String(END_MS + 60_000) })
})

test('missing or non-numeric times are passed through untouched', () => {
  assert.deepEqual(makeTimeWindow(null, null)(), { startTime: null, endTime: null })
  const dates = makeTimeWindow('2026-12-09 08:25', '2026-12-09 09:25')
  assert.deepEqual(dates(), { startTime: '2026-12-09 08:25', endTime: '2026-12-09 09:25' })
})

test('a clock that steps backwards never moves the window back', () => {
  const win = makeTimeWindow(START, END, END_MS)
  assert.deepEqual(win(END_MS - 60_000), { startTime: START, endTime: END })
})
