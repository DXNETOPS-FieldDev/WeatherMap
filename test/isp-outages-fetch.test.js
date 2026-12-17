import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  fetchIspOutages,
  REFERENCE_ASNS,
  parseIspSites,
  correlateIspOutages,
  ispStatusForDevices,
  ispOutageCount,
} from '../src/api/ispOutages.js'

const raw = (name) => JSON.parse(readFileSync(new URL(`./fixtures/ioda/${name}`, import.meta.url)))
const H = 3600 * 1000

/**
 * A stand-in for IODA built from captured responses: `outages/events` answers with the captured events whose
 * location is one of the requested codes, `signals/raw` with the captured signal for that network and source.
 * What it leaves out: IODA's own time filtering (every captured event is returned whatever from/until say),
 * real network errors, CORS and the Portal CSP.
 */
function fakeIoda({ events = [], signals = {}, failSignals = false } = {}) {
  const calls = []
  const fetchJson = async (url) => {
    calls.push(url)
    const u = new URL(url)
    if (u.pathname.endsWith('/outages/events')) {
      const type = u.searchParams.get('entityType')
      const codes = new Set(u.searchParams.get('entityCode').split(','))
      return { data: events.filter((e) => e.location.startsWith(`${type}/`) && codes.has(e.location.split('/')[1])) }
    }
    const m = /\/signals\/raw\/([^/]+)\/([^/]+)$/.exec(u.pathname)
    if (m) {
      if (failSignals) throw new Error('signal fetch failed')
      const key = `${m[1]}/${m[2]}/${u.searchParams.get('datasource')}`
      if (!signals[key]) throw new Error(`no fixture for ${key}`)
      return signals[key]
    }
    throw new Error(`unexpected URL ${url}`)
  }
  return { fetchJson, calls }
}

const regions = [{ id: '4441', iso: 'US-IL', country: 'US', name: 'Illinois' }]
const lookup = () => regions[0]
const chicago = { id: 1, name: 'CHI-RTR-01', latitude: 41.88, longitude: -87.63 }

describe('fetchIspOutages: the IODA requests', () => {
  test('asks for every configured network plus the reference networks, and the regional codes', async () => {
    const ioda = fakeIoda()
    const sites = parseIspSites([{ match: 'CHI-*', isps: [{ asn: 64500, name: 'Test ISP' }] }])
    const now = Date.UTC(2026, 11, 17, 12, 0)
    await fetchIspOutages({ devices: [chicago], sites, regions, lookup, now, fetchJson: ioda.fetchJson })
    const eventCalls = ioda.calls.map((c) => new URL(c)).filter((u) => u.pathname.endsWith('/outages/events'))
    const asnCodes = eventCalls.filter((u) => u.searchParams.get('entityType') === 'asn')
      .flatMap((u) => u.searchParams.get('entityCode').split(','))
    assert.ok(asnCodes.includes('64500'))
    for (const a of REFERENCE_ASNS) assert.ok(asnCodes.includes(String(a)), `reference AS${a} asked for`)
    assert.ok(eventCalls.every((u) => u.searchParams.get('entityCode').split(',').length <= 20))
    const geo = eventCalls.filter((u) => u.searchParams.get('entityType') === 'geoasn')
      .flatMap((u) => u.searchParams.get('entityCode').split(','))
    assert.deepEqual(geo.sort(), ['64500-4441', '64500-US'])
    // the last 24 hours, in epoch seconds
    assert.equal(Number(eventCalls[0].searchParams.get('until')), now / 1000)
    assert.equal(Number(eventCalls[0].searchParams.get('from')), (now - 24 * H) / 1000)
  })

  test('no device has an ISP configured: nothing is asked for', async () => {
    const ioda = fakeIoda()
    const sites = parseIspSites([{ match: 'NYC-*', isps: [{ asn: 701 }] }])
    const r = await fetchIspOutages({ devices: [chicago], sites, regions, lookup, now: Date.now(), fetchJson: ioda.fetchJson })
    assert.deepEqual(r, { outages: [], recovered: [] })
    assert.equal(ioda.calls.length, 0)
  })

  test('an IODA error is thrown, so the map can say ISP data is unavailable', async () => {
    const fetchJson = async () => raw('error-window-too-long.json')
    const sites = parseIspSites([{ match: 'CHI-*', isps: [{ asn: 7922 }] }])
    await assert.rejects(
      fetchIspOutages({ devices: [chicago], sites, regions, lookup, now: Date.now(), fetchJson }),
      /IODA/,
    )
  })
})

describe('fetchIspOutages on replayed real events', () => {
  // 18 Oct 2026 00:00 UTC: IODA's active probing reported all 20 reference ISPs down for an hour, and Comcast's
  // probing signal really did fall 48% — an IODA-side artifact, not a Comcast outage.
  const usEvents = raw('us-20-isps-90d-events.json').data
  const artifactSignals = { 'asn/7922/ping-slash24': raw('artifact-20261018-comcast-signal-ping.json') }
  const comcastSite = parseIspSites([{ match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }] }])
  const duringArtifact = Date.UTC(2026, 9, 18, 0, 30)

  test('the 18 Oct artifact is not shown for a site on Comcast: the reference networks expose it', async () => {
    const ioda = fakeIoda({ events: usEvents, signals: artifactSignals })
    const r = await fetchIspOutages({ devices: [chicago], sites: comcastSite, regions, lookup, now: duringArtifact, fetchJson: ioda.fetchJson })
    assert.deepEqual(r.outages, [])
  })

  test('without the reference networks the same artifact WOULD be shown (why they are asked for)', async () => {
    const ioda = fakeIoda({ events: usEvents, signals: artifactSignals })
    const r = await fetchIspOutages({
      devices: [chicago], sites: comcastSite, regions, lookup, now: duringArtifact, fetchJson: ioda.fetchJson,
      referenceAsns: [],
    })
    assert.equal(r.outages.length, 1)
    assert.equal(r.outages[0].asn, 7922)
  })

  // Optus AS4804, 8 Nov 2023: a real nationwide outage seen by two sources.
  const optusEvents = raw('optus-events.json').data
  const optusSignals = {
    'asn/4804/ping-slash24': raw('optus-signal-ping.json'),
    'asn/4804/bgp': raw('optus-signal-bgp.json'),
  }
  const sydney = { id: 7, name: 'SYD-RTR-01', latitude: -33.87, longitude: 151.21 }
  const optusSite = parseIspSites([{ match: 'SYD-*', isps: [{ asn: 4804, name: 'Optus' }] }])
  const duringOptus = Date.UTC(2023, 10, 7, 20, 0)

  test('the Optus outage is shown, with each event\'s signal drop, and flags the Sydney device', async () => {
    const ioda = fakeIoda({ events: optusEvents, signals: optusSignals })
    const r = await fetchIspOutages({ devices: [sydney], sites: optusSite, regions, lookup: () => null, now: duringOptus, fetchJson: ioda.fetchJson })
    assert.equal(r.outages.length, 2)
    const ping = r.outages.find((e) => e.source === 'ping-slash24')
    assert.ok(ping.drop > 0.95)
    const m = correlateIspOutages([sydney], r.outages, optusSite, () => null)
    assert.equal(m.get(7).length, 2)
  })

  test('the same events a day after they ended are listed as recovered, not as outages', async () => {
    const ioda = fakeIoda({ events: optusEvents, signals: optusSignals })
    const later = Date.UTC(2023, 10, 8, 12, 0)
    const r = await fetchIspOutages({ devices: [sydney], sites: optusSite, regions, lookup: () => null, now: later, fetchJson: ioda.fetchJson })
    assert.equal(r.outages.length, 0)
    assert.equal(r.recovered.length, 2)
  })

  test('a signal that cannot be fetched hides the event (unknown is not an outage) without failing', async () => {
    const ioda = fakeIoda({ events: optusEvents, failSignals: true })
    const r = await fetchIspOutages({ devices: [sydney], sites: optusSite, regions, lookup: () => null, now: duringOptus, fetchJson: ioda.fetchJson })
    assert.deepEqual(r.outages, [])
  })

  test('only the configured networks are reported, never the reference ones', async () => {
    // Optus is configured; the replay also returns 18 Oct reference events — none may appear.
    const ioda = fakeIoda({ events: [...optusEvents, ...usEvents], signals: { ...optusSignals, ...artifactSignals } })
    const r = await fetchIspOutages({ devices: [sydney], sites: optusSite, regions, lookup: () => null, now: duringOptus, fetchJson: ioda.fetchJson })
    assert.ok(r.outages.every((e) => e.asn === 4804))
  })
})

describe('correlateIspOutages: a country-wide regional outage', () => {
  const sites = parseIspSites([{ match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }] }])
  const outage = (region) => ({ entityType: 'geoasn', entityCode: `7922-${region}`, asn: 7922, region, source: 'bgp' })

  test('"Comcast -- United States" (7922-US) flags a Comcast device in Illinois', () => {
    const m = correlateIspOutages([chicago], [outage('US')], sites, () => regions[0])
    assert.equal(m.get(1)?.length, 1)
  })

  test('a Canadian country-wide outage does not flag the Illinois device', () => {
    const m = correlateIspOutages([chicago], [outage('CA')], sites, () => regions[0])
    assert.equal(m.has(1), false)
  })

  test('a state outage still flags only that state', () => {
    assert.equal(correlateIspOutages([chicago], [outage('4441')], sites, () => regions[0]).has(1), true)
    assert.equal(correlateIspOutages([chicago], [outage('4431')], sites, () => regions[0]).has(1), false)
  })
})

describe('ispStatusForDevices: what each device shows', () => {
  const sites = parseIspSites([
    { match: 'CHI-*', isps: [{ asn: 7922, name: 'Comcast' }, { asn: 7018, name: 'AT&T' }] },
  ])
  const dal = { id: 2, name: 'DAL-RTR-01', latitude: 32.78, longitude: -96.8 }
  const ev = (over) => ({ entityType: 'asn', entityCode: '7922', asn: 7922, region: null, regionName: null,
    source: 'bgp', start: Date.UTC(2026, 11, 17, 10, 42), end: Date.UTC(2026, 11, 17, 12, 0), drop: 0.4, ...over })
  const at = Date.UTC(2026, 11, 17, 12, 0)

  test('before the first IODA answer nothing is shown', () => {
    assert.equal(ispStatusForDevices([chicago], null, sites, () => regions[0]).size, 0)
  })

  test('no outage: the device says so and names its ISPs (no data and "fine" must look different)', () => {
    const m = ispStatusForDevices([chicago, dal], { outages: [], recovered: [], at }, sites, () => regions[0])
    const s = m.get(1)
    assert.equal(s.status, 'ok')
    assert.deepEqual(s.isps.map((i) => i.name), ['Comcast', 'AT&T'])
    assert.equal(s.checkedAt, at)
    assert.equal(m.has(2), false, 'a device with no ISP configured gets no ISP status at all')
  })

  test('IODA unreachable: configured devices say unavailable, with the reason', () => {
    const s = ispStatusForDevices([chicago], { error: 'IODA HTTP 503' }, sites, () => regions[0]).get(1)
    assert.equal(s.status, 'unavailable')
    assert.equal(s.error, 'IODA HTTP 503')
  })

  test('two sources for the same network are one outage: earliest start, biggest drop, both sources', () => {
    const data = { outages: [ev(), ev({ source: 'ping-slash24', start: ev().start + 5 * 60000, drop: 0.9 })], recovered: [], at }
    const s = ispStatusForDevices([chicago], data, sites, () => regions[0]).get(1)
    assert.equal(s.status, 'outage')
    assert.equal(s.outages.length, 1)
    const o = s.outages[0]
    assert.equal(o.ispName, 'Comcast')
    assert.equal(o.asn, 7922)
    assert.equal(o.regionName, null)
    assert.equal(o.start, ev().start)
    assert.equal(o.drop, 0.9)
    assert.deepEqual(o.sources.sort(), ['bgp', 'ping-slash24'])
  })

  test('a regional outage carries its region name; recovered ones are listed separately', () => {
    const data = {
      outages: [ev({ entityType: 'geoasn', entityCode: '7922-4441', region: '4441', regionName: 'Illinois' })],
      recovered: [ev({ asn: 7018, entityCode: '7018', end: at - H })],
      at,
    }
    const s = ispStatusForDevices([chicago], data, sites, () => regions[0]).get(1)
    assert.equal(s.outages[0].regionName, 'Illinois')
    assert.equal(s.recovered.length, 1)
    assert.equal(s.recovered[0].ispName, 'AT&T')
  })

  test('the menu count is distinct outages across the devices shown, not devices', () => {
    const data = { outages: [ev()], recovered: [], at }
    const chi2 = { ...chicago, id: 3, name: 'CHI-RTR-02' }
    const m = ispStatusForDevices([chicago, chi2], data, sites, () => regions[0])
    assert.equal(ispOutageCount([{ isp: m.get(1) }, { isp: m.get(3) }, { isp: undefined }]), 1)
    assert.equal(ispOutageCount([]), 0)
  })
})
