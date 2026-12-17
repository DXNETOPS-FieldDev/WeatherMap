// Wording of the popup's ISP line (src/lib/ispDisplay.js) — run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ispOutageTitle, ispOutageDetail, sourceLabel } from '../src/lib/ispDisplay.js'

const o = { ispName: 'Comcast', asn: 7922, regionName: 'Illinois', start: Date.UTC(2026, 11, 17, 16, 42), drop: 0.623,
  sources: ['bgp', 'ping-slash24'] }
const time = (ms) => new Date(ms).toISOString().slice(11, 16) // fixed formatter so the test doesn't depend on the TZ

test('title: ISP, AS number and region; a network-wide outage says so', () => {
  assert.equal(ispOutageTitle(o), 'Comcast (AS7922) — Illinois')
  assert.equal(ispOutageTitle({ ...o, regionName: null }), 'Comcast (AS7922) — network-wide')
})

test('detail: since when, how far the signal fell, and which IODA sources saw it', () => {
  assert.equal(ispOutageDetail(o, time), 'since 16:42 · signal down 62% · IODA: routing (BGP), active probing')
})

test('an unknown drop is left out, not shown as 0%', () => {
  assert.equal(ispOutageDetail({ ...o, drop: null, sources: ['merit-nt'] }, time), 'since 16:42 · IODA: telescope')
})

test('an unknown source name is shown as it is', () => {
  assert.equal(sourceLabel('new-thing'), 'new-thing')
  assert.equal(sourceLabel('gtr'), 'Google traffic')
})
