// Unit tests for src/lib/refreshHealth.js — run with `npm test`.
//
// From v1.1.6 WeatherMap refreshes devices and alarms itself, so a NOC screen can run without Portal
// auto-refresh. Two failure modes seen on a lab Portal (2026-12-10) must not go unnoticed:
//   - with no Portal session the Spectrum proxy answers 404, so alarm refreshes fail and the map keeps
//     showing the last alarms, with only a console warning;
//   - a device query answered with a sign-in page (HTTP 200, HTML) parses as zero devices, which emptied the map.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { keepPreviousDevices, refreshStatus } from '../src/lib/refreshHealth.js'

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 10, 23, 0, 0)

describe('keepPreviousDevices', () => {
  const some = [{ id: 1 }, { id: 2 }]

  test('a refresh that returns no devices after a good load keeps the previous ones', () => {
    assert.equal(keepPreviousDevices(67, [], false), true)
  })

  test('the first load is shown as it is, even when empty (an empty group is real)', () => {
    assert.equal(keepPreviousDevices(0, [], true), false)
  })

  test('a group that was already empty stays empty', () => {
    assert.equal(keepPreviousDevices(0, [], false), false)
  })

  test('a refresh with devices is always taken, even fewer than before', () => {
    assert.equal(keepPreviousDevices(67, some, false), false)
  })
})

describe('refreshStatus', () => {
  const alarms = (over = {}) => ({ name: 'Alarms', intervalMs: MIN, lastOkAt: T0, lastFailed: false, ...over })
  const devices = (over = {}) => ({ name: 'Devices', intervalMs: 5 * MIN, lastOkAt: T0, lastFailed: false, ...over })

  test('all fresh: ok, and updatedAt is the alarms update (the most frequent refresh)', () => {
    const s = refreshStatus([devices({ lastOkAt: T0 - 2 * MIN }), alarms()], T0 + 30_000)
    assert.equal(s.level, 'ok')
    assert.equal(s.updatedAt, T0)
  })

  test('last attempt failed but still recent: warn, naming the source and its last success', () => {
    const s = refreshStatus([devices(), alarms({ lastFailed: true })], T0 + 2 * MIN)
    assert.deepEqual({ level: s.level, source: s.source, since: s.since }, { level: 'warn', source: 'Alarms', since: T0 })
  })

  test('alarms (1-minute interval) count as failed after 5 minutes without an update, not before', () => {
    const src = [devices({ lastOkAt: T0 + 4 * MIN }), alarms({ lastFailed: true })]
    assert.equal(refreshStatus(src, T0 + 5 * MIN - 1000).level, 'warn')
    assert.equal(refreshStatus(src, T0 + 5 * MIN + 1000).level, 'failed')
  })

  test('devices (5-minute interval) count as failed after 3 intervals (15 minutes)', () => {
    const src = [devices({ lastFailed: true }), alarms({ lastOkAt: T0 + 14 * MIN })]
    assert.equal(refreshStatus(src, T0 + 14 * MIN).level, 'warn')
    const s = refreshStatus(src, T0 + 16 * MIN)
    assert.deepEqual({ level: s.level, source: s.source }, { level: 'failed', source: 'Devices' })
  })

  test('the worst source wins', () => {
    const s = refreshStatus([devices({ lastOkAt: T0 - 20 * MIN, lastFailed: true }), alarms({ lastFailed: true })], T0 + MIN)
    assert.equal(s.level, 'failed')
    assert.equal(s.source, 'Devices')
  })

  test('a source with refresh turned off (interval 0) is never stale', () => {
    const s = refreshStatus([devices({ intervalMs: 0, lastOkAt: T0 - 600 * MIN }), alarms()], T0 + 30_000)
    assert.equal(s.level, 'ok')
  })

  // Spectrum is optional: without it the proxy answers 500 on every alarm request. A source that has never
  // worked is treated as not set up, not as broken, or every install without Spectrum would show a red banner.
  // (Devices that never load already show "Failed to load devices".)
  test('a source that never succeeded is not set up, not stale: ignored', () => {
    const src = [devices(), alarms({ lastOkAt: null, lastFailed: true })]
    assert.equal(refreshStatus(src, T0 + 2 * MIN).level, 'ok')
    const tenHoursLater = [devices({ lastOkAt: T0 + 599 * MIN }), alarms({ lastOkAt: null, lastFailed: true })]
    assert.equal(refreshStatus(tenHoursLater, T0 + 600 * MIN).level, 'ok')
  })

  test('alarms that worked and then stopped do turn the banner red', () => {
    const src = [devices({ lastOkAt: T0 + 9 * MIN }), alarms({ lastOkAt: T0, lastFailed: true })]
    assert.equal(refreshStatus(src, T0 + 6 * MIN).level, 'failed')
  })

  test('recovers: a success after failures is ok again', () => {
    const s = refreshStatus([devices(), alarms({ lastOkAt: T0 + 10 * MIN, lastFailed: false })], T0 + 10 * MIN + 1000)
    assert.equal(s.level, 'ok')
  })

  test('nothing tracked (every refresh off): ok, updatedAt from whatever loaded', () => {
    const s = refreshStatus([devices({ intervalMs: 0 }), alarms({ intervalMs: 0, lastOkAt: T0 - MIN })], T0)
    assert.equal(s.level, 'ok')
    assert.equal(s.updatedAt, T0 - MIN)
  })
})
