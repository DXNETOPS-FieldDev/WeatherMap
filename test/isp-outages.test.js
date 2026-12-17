// Unit tests for the ISP Outages layer (src/api/ispOutages.js) — run with `npm test`.
//
// Parsing, "active now", signal-drop and artifact tests use REAL IODA v2 responses captured 2026-12-17
// (test/fixtures/ioda/): the Optus nationwide outage of 8 Nov 2023 (a known real outage, seen by two sources),
// 90 days of events for 20 large US ISPs (none a real ISP-wide outage: two IODA-side artifacts, long and short
// low-impact routing events), and the raw signals behind three of them. Config and matching tests use small
// synthetic devices so the expected answer is obvious.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseIodaEvents,
  isActive,
  signalDrop,
  isArtifact,
  selectOutages,
  recentlyRecovered,
  parseIspSites,
  ispsForDevice,
  correlateIspOutages,
  regionForDevice,
  iodaCodes,
} from '../src/api/ispOutages.js'

const raw = (name) => JSON.parse(readFileSync(new URL(`./fixtures/ioda/${name}`, import.meta.url)))
const untilOf = (resp) => Number(resp.requestParameters.until) * 1000
const H = 3600 * 1000

const optusResp = raw('optus-events.json')
const usResp = raw('us-20-isps-90d-events.json')
const optus = parseIodaEvents(optusResp)
const us = parseIodaEvents(usResp)
const usNow = untilOf(usResp)

describe('parseIodaEvents (real IODA responses)', () => {
  test('Optus: two events for AS4804, one per source', () => {
    assert.equal(optus.length, 2)
    assert.deepEqual(optus.map((e) => e.source).sort(), ['bgp', 'ping-slash24'])
    for (const e of optus) {
      assert.equal(e.entityType, 'asn')
      assert.equal(e.asn, 4804)
      assert.equal(e.region, null)
    }
  })

  test('times are epoch milliseconds; end = start + duration', () => {
    const ping = optus.find((e) => e.source === 'ping-slash24')
    assert.equal(ping.start, Date.UTC(2023, 10, 7, 17, 0))
    assert.equal(ping.end - ping.start, ping.durationS * 1000)
    assert.ok(ping.durationS > 11 * 3600 && ping.durationS < 12 * 3600)
  })

  test('the 90-day US query parses all 57 events', () => {
    assert.equal(us.length, 57)
    assert.ok(us.every((e) => Number.isInteger(e.asn) && e.name))
  })

  test('a geoasn location is one ISP in one region', () => {
    // Shape observed in live responses on 2026-12-17: "geoasn/13768-4431", name "COGECO-PEER1 -- Texas".
    const [e] = parseIodaEvents({ data: [{ location: 'geoasn/13768-4431', location_name: 'COGECO-PEER1 -- Texas',
      datasource: 'bgp', start: 1, duration: 60, score: 5 }] })
    assert.equal(e.entityType, 'geoasn')
    assert.equal(e.asn, 13768)
    assert.equal(e.region, '4431')
    assert.equal(e.regionName, 'Texas')
  })

  test('an empty answer is no events; an IODA error is thrown with its message', () => {
    assert.deepEqual(parseIodaEvents(raw('empty-comcast-7d-events.json')), [])
    assert.throws(() => parseIodaEvents(raw('error-window-too-long.json')), /must not exceed 28 days/)
  })
})

describe('isActive: an ongoing event runs to the query time', () => {
  test('exactly the three ongoing events in the US query are active', () => {
    const active = us.filter((e) => isActive(e, usNow)).map((e) => e.asn).sort((a, b) => a - b)
    assert.deepEqual(active, [6128, 7029, 22773])   // Optimum, Windstream, Cox
  })

  test('the Optus events, long over, are not active at the time of the query', () => {
    assert.equal(optus.some((e) => isActive(e, untilOf(optusResp))), false)
  })
})

describe('signalDrop: how far the ISP fell below its own baseline', () => {
  const ev = (start, hours) => ({ start, end: start + hours * H })

  test('Optus, active probing: 100%', () => {
    const d = signalDrop(raw('optus-signal-ping.json'), ev(Date.UTC(2023, 10, 7, 17, 0), 11.8))
    assert.ok(d > 0.95, `drop ${d}`)
  })

  test('Optus, routing: about 59%', () => {
    const d = signalDrop(raw('optus-signal-bgp.json'), ev(Date.UTC(2023, 10, 7, 17, 5), 9.3))
    assert.ok(d > 0.5 && d < 0.7, `drop ${d}`)
  })

  test('Mediacom 10 Dec: about 3% — far below the 20% bar', () => {
    const d = signalDrop(raw('mediacom-20261210-signal-bgp.json'), ev(Date.UTC(2026, 11, 10, 6, 10), 8.2))
    assert.ok(d < 0.1, `drop ${d}`)
  })

  test('the 18 Oct artifact still shows a big drop (so drop alone is not enough)', () => {
    const d = signalDrop(raw('artifact-20261018-comcast-signal-ping.json'), ev(Date.UTC(2026, 9, 18, 0, 0), 1))
    assert.ok(d > 0.3, `drop ${d}`)
  })

  test('no usable signal gives null, not 0', () => {
    assert.equal(signalDrop({ data: [] }, ev(0, 1)), null)
    assert.equal(signalDrop({ data: [[{ from: 0, step: 60, values: [null, null] }]] }, ev(0, 1)), null)
  })
})

describe('isArtifact: one source, same minute, many unrelated networks', () => {
  test('every 18 Oct active-probing event (all 20 ISPs) is an artifact', () => {
    const oct18 = us.filter((e) => e.source === 'ping-slash24' && e.start === Date.UTC(2026, 9, 18, 0, 0))
    assert.equal(oct18.length, 20)
    assert.ok(oct18.every((e) => isArtifact(e, us)))
  })

  test('the 17 Nov telescope events (5 ISPs) are artifacts', () => {
    const nov17 = us.filter((e) => e.source === 'merit-nt')
    assert.equal(nov17.length, 5)
    assert.ok(nov17.every((e) => isArtifact(e, us)))
  })

  test('two networks at the same minute (15 Oct) are not enough to call it an artifact', () => {
    const oct15 = us.filter((e) => e.start === Date.UTC(2026, 9, 15, 22, 20))
    assert.equal(oct15.length, 2)
    assert.ok(oct15.every((e) => !isArtifact(e, us)))
  })

  test('Optus is not an artifact: two sources saw the same network', () => {
    assert.ok(optus.every((e) => !isArtifact(e, optus)))
  })
})

describe('selectOutages: the three-part rule', () => {
  const drops = (map) => (e) => (e.asn in map ? map[e.asn] : null)

  test('the US query keeps nothing: the active events are all small drops', () => {
    const kept = selectOutages(us, { now: usNow, dropOf: drops({ 6128: 0.05, 7029: 0.047, 22773: 0.04 }) })
    assert.deepEqual(kept, [])
  })

  test('a 20% drop is enough; 19% is not', () => {
    const one = us.filter((e) => e.asn === 7029 && isActive(e, usNow))
    assert.equal(selectOutages(one, { now: usNow, dropOf: () => 0.2 }).length, 1)
    assert.equal(selectOutages(one, { now: usNow, dropOf: () => 0.19 }).length, 0)
  })

  test('an unknown drop (signal unavailable) is not shown as an outage', () => {
    const one = us.filter((e) => e.asn === 7029 && isActive(e, usNow))
    assert.equal(selectOutages(one, { now: usNow, dropOf: () => null }).length, 0)
  })

  test('Optus, replayed as if now were mid-outage, is kept', () => {
    const now = Date.UTC(2023, 10, 7, 20, 0)
    const live = optus.map((e) => ({ ...e, end: now }))   // an ongoing event ends at the query time
    const kept = selectOutages(live, { now, dropOf: (e) => (e.source === 'bgp' ? 0.59 : 1) })
    assert.equal(kept.length, 2)
  })
})

describe('recentlyRecovered', () => {
  test('lists events that ended in the last 24 h, newest first', () => {
    const rec = recentlyRecovered(us, { now: usNow, withinMs: 24 * H })
    assert.ok(rec.length > 0)
    assert.ok(rec.every((e) => !isActive(e, usNow) && usNow - e.end <= 24 * H))
    assert.deepEqual(rec, [...rec].sort((a, b) => b.end - a.end))
  })
})

describe('parseIspSites: the runtime-config list of which ISPs serve which sites', () => {
  test('keeps valid entries, drops broken ones, accepts "AS7922" and 7922', () => {
    const sites = parseIspSites([
      { match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }, { asn: 'AS7018', name: 'AT&T' }] },
      { match: ' NYC-RTR-01 ', isps: [{ asn: 701 }] },
      { match: '', isps: [{ asn: 1 }] },              // no match
      { match: 'X', isps: [{ asn: 'abc' }] },          // no valid ISP
      'nonsense',
    ])
    assert.equal(sites.length, 2)
    assert.deepEqual(sites[0].isps, [{ asn: 7922, name: 'Comcast' }, { asn: 7018, name: 'AT&T' }])
    assert.equal(sites[1].match, 'NYC-RTR-01')
    assert.deepEqual(sites[1].isps, [{ asn: 701, name: 'AS701' }])
  })

  test('missing or wrong-type config is an empty list', () => {
    assert.deepEqual(parseIspSites(undefined), [])
    assert.deepEqual(parseIspSites({}), [])
  })
})

describe('ispsForDevice and correlateIspOutages', () => {
  const sites = parseIspSites([
    { match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }] },
    { match: 'CHI-RTR-02', isps: [{ asn: 7018, name: 'AT&T' }] },
    { match: 'NYC-RTR-01', isps: [{ asn: 701, name: 'Verizon' }] },
  ])
  const dev = (id, name) => ({ id, name, latitude: 41.88, longitude: -87.63 })

  test('a prefix ("CHI-*") and an exact name both apply; names are case-insensitive', () => {
    assert.deepEqual(ispsForDevice(dev(1, 'chi-rtr-02'), sites).map((i) => i.asn).sort(), [7018, 7922])
    assert.deepEqual(ispsForDevice(dev(2, 'NYC-RTR-01'), sites).map((i) => i.asn), [701])
    assert.deepEqual(ispsForDevice(dev(3, 'DAL-RTR-01'), sites), [])
  })

  const outage = (over) => ({ entityType: 'asn', asn: 7922, region: null, source: 'bgp', start: 0, end: 1, name: 'AS7922', ...over })

  test('an ISP-wide outage flags every device that uses that ISP', () => {
    const m = correlateIspOutages([dev(1, 'CHI-RTR-01'), dev(2, 'NYC-RTR-01')], [outage()], sites, () => null)
    assert.equal(m.get(1).length, 1)
    assert.equal(m.has(2), false)
  })

  test('a regional (geoasn) outage flags only devices in that region', () => {
    const regional = outage({ entityType: 'geoasn', region: '4441', regionName: 'Illinois' })
    const devices = [dev(1, 'CHI-RTR-01'), { ...dev(2, 'CHI-RTR-03'), latitude: 32.78, longitude: -96.8 }]
    const regionOf = (d) => (d.latitude > 37 ? '4441' : '4431')
    const m = correlateIspOutages(devices, [regional], sites, regionOf)
    assert.equal(m.get(1).length, 1)
    assert.equal(m.has(2), false)
  })

  test('a device with no ISP configured is never flagged', () => {
    const m = correlateIspOutages([dev(9, 'DAL-RTR-01')], [outage()], sites, () => null)
    assert.equal(m.size, 0)
  })
})

describe('regions: per-site override and the IODA codes to ask for', () => {
  const regions = [
    { id: '4441', iso: 'US-IL', country: 'US', name: 'Illinois' },
    { id: '4431', iso: 'US-TX', country: 'US', name: 'Texas' },
  ]
  // stands in for the coordinate lookup (src/lib/regions.js has its own tests)
  const lookup = (d) => (d.latitude > 37 ? regions[0] : regions[1])
  const sites = parseIspSites([
    { match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }] },
    { match: 'CHI-RTR-09', region: 'us-tx', isps: [{ asn: 7018, name: 'AT&T' }] },   // coordinates are wrong
    { match: 'BAD-*', region: 'XX-99', isps: [{ asn: 701 }] },
  ])
  const dev = (id, name, latitude = 41.88) => ({ id, name, latitude, longitude: -87.63 })

  test('parseIspSites keeps an ISO region override, upper-cased', () => {
    assert.equal(sites[1].region, 'US-TX')
    assert.equal(sites[0].region, null)
  })

  test('a device gets its region from its coordinates, unless a matching site overrides it', () => {
    assert.equal(regionForDevice(dev(1, 'CHI-RTR-01'), sites, regions, lookup).iso, 'US-IL')
    assert.equal(regionForDevice(dev(2, 'CHI-RTR-09'), sites, regions, lookup).iso, 'US-TX')
  })

  test('an override naming an unknown region falls back to the coordinates', () => {
    assert.equal(regionForDevice(dev(3, 'BAD-1'), sites, regions, lookup).iso, 'US-IL')
  })

  test('codes to query: each ISP network, the ISP in the device region, and the ISP in the device country', () => {
    const q = iodaCodes([dev(1, 'CHI-RTR-01'), dev(2, 'CHI-RTR-09'), dev(4, 'DAL-1', 32.8)], sites, regions, lookup)
    assert.deepEqual(q.asn.sort(), ['7018', '7922'])
    // CHI-RTR-09 matches "CHI-*" too, so it also uses Comcast — in its overridden region, Texas (7922-4431).
    assert.deepEqual(q.geoasn.sort(), ['7018-4431', '7018-US', '7922-4431', '7922-4441', '7922-US'])
  })

  test('a device outside the bundled regions still gets its ISP-wide code, and no regional ones', () => {
    const q = iodaCodes([dev(5, 'CHI-RTR-05')], sites, regions, () => null)
    assert.deepEqual(q.asn, ['7922'])
    assert.deepEqual(q.geoasn, [])
  })
})
