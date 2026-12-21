import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseIspValue,
  parseSpectrumModels,
  ispSitesFromSpectrum,
  isAttributeId,
  pickTraceGroups,
  latestRecordTime,
  firstPublicHop,
  discoverIspSites,
} from '../src/api/ispSources.js'
import { ispsForDevice } from '../src/api/ispOutages.js'

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/isp-sources/${name}`, import.meta.url)))
const spectrum = fx('spectrum-interface-field.json')
const appneta = fx('appneta-traceroutes.json')

describe('parseIspValue — an ISP written in an interface or device field', () => {
  test('the Dev convention "ISP: Comcast (AS7922)"', () => {
    assert.deepEqual(parseIspValue('ISP: Comcast (AS7922)'), [{ asn: 7922, name: 'Comcast' }])
  })
  test('a bare AS number, with or without a space', () => {
    assert.deepEqual(parseIspValue('AS7018'), [{ asn: 7018, name: 'AS7018' }])
    assert.deepEqual(parseIspValue('as 7018'), [{ asn: 7018, name: 'AS7018' }])
  })
  test('two ISPs in one value, without duplicates', () => {
    assert.deepEqual(parseIspValue('Comcast AS7922; AT&T AS7018, AS7922'),
      [{ asn: 7922, name: 'Comcast' }, { asn: 7018, name: 'AT&T' }])
  })
  test('a name without an AS number uses the names map, case-insensitive, whole words only', () => {
    const names = { Comcast: 7922, 'AT&T': 7018, Verizon: 'AS701' }
    assert.deepEqual(parseIspValue('WAN - comcast circuit 81-552', names), [{ asn: 7922, name: 'Comcast' }])
    assert.deepEqual(parseIspValue('Uplink to AT&T / Verizon LTE', names),
      [{ asn: 7018, name: 'AT&T' }, { asn: 701, name: 'Verizon' }])
    assert.deepEqual(parseIspValue('Seattle core uplink', { ATT: 7018 }), [], '"att" inside "Seattle" is not AT&T')
  })
  test('an AS number wins over the names map for that value', () => {
    assert.deepEqual(parseIspValue('ISP: Comcast (AS7922)', { Comcast: 1 }), [{ asn: 7922, name: 'Comcast' }])
  })
  test('nothing usable → empty', () => {
    for (const v of [null, undefined, '', '   ', '*not-set*', 'WAN interface: ISP-1', 'ASN unknown', 42]) {
      assert.deepEqual(parseIspValue(v, { Comcast: 7922 }), [], String(v))
    }
  })
})

describe('isAttributeId — the configured attribute goes into a Spectrum XML query, so only hex ids pass', () => {
  test('accepts hex ids', () => {
    assert.equal(isAttributeId('0x12c03'), true)
    assert.equal(isAttributeId('0x11F7E'), true)
  })
  test('rejects anything else', () => {
    for (const v of [null, '', '12c03', '0x', '0x12c03"/><x', 'ifAlias', 0x12c03]) assert.equal(isAttributeId(v), false, String(v))
  })
})

describe('parseSpectrumModels — real POST restful/models responses', () => {
  test('8 interfaces with a value', () => {
    const rows = parseSpectrumModels(spectrum.withValues, '0x12c03')
    assert.equal(rows.length, 8)
    assert.deepEqual(rows.find((r) => r.name === 'EDGE-4-Atlanta_vni-0/0.0'),
      { name: 'EDGE-4-Atlanta_vni-0/0.0', value: 'ISP: Comcast (AS7922)' })
  })
  test('no matches: Spectrum answers "model-responses": "" (a string), not a list', () => {
    assert.equal(spectrum.noValues['model-response-list']['model-responses'], '')
    assert.deepEqual(parseSpectrumModels(spectrum.noValues, '0x12bfb'), [])
  })
  test('a single match comes back as an object, not a list', () => {
    const one = structuredClone(spectrum.withValues)
    one['model-response-list']['model-responses'].model = one['model-response-list']['model-responses'].model[0]
    assert.equal(parseSpectrumModels(one, '0x12c03').length, 1)
  })
  test('broken input → empty', () => {
    assert.deepEqual(parseSpectrumModels(null, '0x12c03'), [])
    assert.deepEqual(parseSpectrumModels({}, '0x12c03'), [])
  })
})

describe('ispSitesFromSpectrum — rows → one site entry per edge device (exact name)', () => {
  const rows = parseSpectrumModels(spectrum.withValues, '0x12c03')
  const devices = ['EDGE-1-NewYorkCity', 'EDGE-2-Seattle', 'EDGE-3-SanFrancisco', 'EDGE-4-Atlanta', 'DEN-SW-01']

  test('each router gets both ISPs, each tagged with its interface', () => {
    const sites = ispSitesFromSpectrum(rows, devices)
    assert.equal(sites.length, 4)
    const atl = sites.find((s) => s.match === 'EDGE-4-Atlanta')
    assert.deepEqual(atl.isps, [
      { asn: 7922, name: 'Comcast', via: 'WAN vni-0/0.0' },
      { asn: 7018, name: 'AT&T', via: 'WAN vni-0/1.0' },
    ])
    assert.deepEqual(ispsForDevice({ name: 'EDGE-4-Atlanta' }, sites).map((i) => i.asn), [7922, 7018])
    assert.deepEqual(ispsForDevice({ name: 'DEN-SW-01' }, sites), [], 'edge devices only')
  })
  test('the longest device name wins ("EDGE-1" vs "EDGE-1-B")', () => {
    const sites = ispSitesFromSpectrum([{ name: 'EDGE-1-B_ge0', value: 'AS7922' }], ['EDGE-1', 'EDGE-1-B'])
    assert.deepEqual(sites.map((s) => s.match), ['EDGE-1-B'])
  })
  test('a value on the device model itself counts, tagged "device"', () => {
    const sites = ispSitesFromSpectrum([{ name: 'EDGE-2-Seattle', value: 'AS7018' }], devices)
    assert.deepEqual(sites[0].isps, [{ asn: 7018, name: 'AS7018', via: 'device' }])
  })
  test('rows for devices not on the map, and values with no ISP, are ignored', () => {
    assert.deepEqual(ispSitesFromSpectrum([
      { name: 'OTHER-RTR_ge0', value: 'AS7922' },
      { name: 'EDGE-2-Seattle_ge0', value: 'WAN interface: ISP-1' },
    ], devices), [])
  })
  test('device names match case-insensitively, the site keeps the map\'s spelling', () => {
    const sites = ispSitesFromSpectrum([{ name: 'edge-2-seattle_ge0', value: 'AS7922' }], devices)
    assert.equal(sites[0].match, 'EDGE-2-Seattle')
  })
})

describe('AppNeta first hop — real v3 traceroute responses', () => {
  test('latestRecordTime takes the most recently seen route', () => {
    assert.equal(latestRecordTime(appneta.traces['308111'].list) > 0, true)
    const list = [{ lastSeen: 5, traceRouteRecordTimes: [1, 5] }, { lastSeen: 9, traceRouteRecordTimes: [9] }]
    assert.equal(latestRecordTime(list), 9)
    assert.equal(latestRecordTime(appneta.traces['310541'].list), null, 'a path with no traceroute')
    assert.equal(latestRecordTime(null), null)
  })
  test('first hop whose network is public', () => {
    assert.deepEqual(firstPublicHop(appneta.traces['308108'].detail), { asn: 3549, name: 'Level 3 Parent' })
    assert.deepEqual(firstPublicHop(appneta.traces['308111'].detail), { asn: 7018, name: 'AT&T Enterprises' })
  })
  test('a route that never leaves private space → null', () => {
    assert.equal(firstPublicHop(appneta.traces['380411'].detail), null)
    assert.equal(firstPublicHop(null), null)
    assert.equal(firstPublicHop({ hops: [{ network: { type: 'public', asn: 0, name: '' } }] }), null, 'asn 0 is no network')
  })
  test('pickTraceGroups: one group per monitoring point and ISP name, only devices on the map, not disabled', () => {
    const groups = pickTraceGroups(appneta.paths, ['MP-SanFran', 'MP-Miami'])
    const keys = groups.map((g) => `${g[0].sourceAppliance}|${g[0].ispName}`)
    assert.equal(new Set(keys).size, keys.length, 'no duplicate groups')
    for (const g of groups) {
      assert.ok(g.length >= 1 && g.length <= 3, 'at most 3 candidates per group by default')
      assert.ok(g.every((p) => p.sourceAppliance === g[0].sourceAppliance && p.ispName === g[0].ispName && !p.disabled))
    }
    assert.deepEqual([...new Set(groups.map((g) => g[0].sourceAppliance))].sort(), ['MP-Miami', 'MP-SanFran'])
    const sanFranIsps = appneta.paths.filter((p) => p.sourceAppliance === 'MP-SanFran' && !p.disabled).map((p) => p.ispName)
    assert.equal(groups.filter((g) => g[0].sourceAppliance === 'MP-SanFran').length, new Set(sanFranIsps).size)
    const miamiLumen = appneta.paths.filter((p) => p.sourceAppliance === 'MP-Miami' && p.ispName === 'Lumen' && !p.disabled)
    assert.ok(miamiLumen.length > 3, 'the fixture has more Miami/Lumen paths than one group holds')
    assert.deepEqual(groups.find((g) => g[0].sourceAppliance === 'MP-Miami' && g[0].ispName === 'Lumen').map((p) => p.id),
      miamiLumen.slice(0, 3).map((p) => p.id), 'candidates keep inventory order')
    const disabled = { ...appneta.paths[0], id: 1, sourceAppliance: 'MP-X', disabled: true }
    assert.deepEqual(pickTraceGroups([disabled], ['MP-X']), [])
  })
  test('pickTraceGroups: candidates per group can be set', () => {
    const groups = pickTraceGroups(appneta.paths, ['MP-Miami'], 1)
    assert.ok(groups.length > 0 && groups.every((g) => g.length === 1))
  })
})

/**
 * Stand-ins for the two proxies, answering from the captured responses. They leave out: the JSP proxies
 * themselves (allow-list, auth), HTTP errors other than the ones thrown here, and the Portal CSP.
 */
function fakeSources({ spectrumBody = spectrum.withValues, failSpectrum = false, failAppNeta = false } = {}) {
  const calls = []
  return {
    calls,
    spectrumSearch: async (attr) => { calls.push(`spectrum ${attr}`); if (failSpectrum) throw new Error('Spectrum HTTP 500'); return spectrumBody },
    appnetaJson: async (path) => {
      calls.push(`appneta ${path}`)
      if (failAppNeta) throw new Error('AppNeta HTTP 502')
      if (path === 'v3/path') return appneta.paths
      let m = /^v3\/path\/(\d+)\/traceRoute$/.exec(path)
      if (m) return appneta.traces[m[1]]?.list ?? []
      m = /^v3\/traceRoute\/(\d+)\/(\d+)$/.exec(path)
      if (m) return appneta.traces[m[1]].detail
      throw new Error(`unexpected ${path}`)
    },
  }
}

describe('discoverIspSites — both sources together', () => {
  const devices = [{ name: 'EDGE-4-Atlanta' }, { name: 'MP-Miami' }, { name: 'MP-SanFran' }, { name: 'DEN-SW-01' }]

  test('both off → no requests at all', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices, config: {}, ...f })
    assert.deepEqual(r, { sites: [], errors: [] })
    assert.equal(f.calls.length, 0)
  })
  test('an attribute that is not a hex id is refused without a request', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices, config: { fromInterfaces: { attribute: 'ifAlias' } }, ...f })
    assert.equal(f.calls.length, 0)
    assert.match(r.errors[0], /attribute/)
  })
  test('Spectrum field: Atlanta gets Comcast and AT&T', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices, config: { fromInterfaces: { attribute: '0x12c03' } }, ...f })
    assert.deepEqual(f.calls, ['spectrum 0x12c03'])
    assert.deepEqual(ispsForDevice({ name: 'EDGE-4-Atlanta' }, r.sites).map((i) => i.asn), [7922, 7018])
  })
  test('AppNeta: each monitoring point gets the networks of its first public hops', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices, config: { fromAppNeta: true }, ...f })
    const miami = ispsForDevice({ name: 'MP-Miami' }, r.sites)
    assert.ok(miami.some((i) => i.asn === 3549 && i.name === 'Level 3 Parent' && i.via === 'AppNeta first hop'))
    const sanFran = ispsForDevice({ name: 'MP-SanFran' }, r.sites)
    assert.ok(sanFran.some((i) => i.asn === 7018))
    assert.deepEqual(ispsForDevice({ name: 'EDGE-4-Atlanta' }, r.sites), [], 'not a monitoring point')
    const traced = f.calls.map((c) => /^appneta v3\/path\/(\d+)\/traceRoute$/.exec(c)?.[1]).filter(Boolean).map(Number)
    const onMap = new Set(appneta.paths.filter((p) => ['MP-Miami', 'MP-SanFran'].includes(p.sourceAppliance)).map((p) => p.id))
    assert.ok(traced.length > 0)
    assert.deepEqual(traced.filter((id) => !onMap.has(id)), [], 'only monitoring points on the map are traced')
  })
  // Paths built on the four captured traces: 308108 and 308111 reach a public network, 380411 stays private,
  // 310541 has no traceroute at all.
  const mpPaths = (ids) => ids.map((id) => ({ id, sourceAppliance: 'MP-X', ispName: 'Lumen', disabled: false }))
  const withPaths = (f, list) => ({ ...f, appnetaJson: (path) => (path === 'v3/path' ? Promise.resolve(list) : f.appnetaJson(path)) })
  const traced = (f) => f.calls.map((c) => /^appneta v3\/path\/(\d+)\/traceRoute$/.exec(c)?.[1]).filter(Boolean).map(Number)

  test('AppNeta retry: a path with no usable trace is followed by the next one with the same ISP name', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices: [{ name: 'MP-X' }], config: { fromAppNeta: true }, ...withPaths(f, mpPaths([310541, 380411, 308108])) })
    assert.deepEqual(traced(f), [310541, 380411, 308108])
    assert.deepEqual(ispsForDevice({ name: 'MP-X' }, r.sites).map((i) => i.asn), [3549])
  })
  test('AppNeta retry stops at the first path that gives a network', async () => {
    const f = fakeSources()
    await discoverIspSites({ devices: [{ name: 'MP-X' }], config: { fromAppNeta: true }, ...withPaths(f, mpPaths([308108, 308111])) })
    assert.deepEqual(traced(f), [308108])
  })
  test('AppNeta retry gives up after the candidates of a group', async () => {
    const f = fakeSources()
    const r = await discoverIspSites({ devices: [{ name: 'MP-X' }], config: { fromAppNeta: true }, perGroup: 2,
      ...withPaths(f, mpPaths([310541, 380411, 308108])) })
    assert.deepEqual(traced(f), [310541, 380411])
    assert.deepEqual(r.sites, [])
  })
  test('AppNeta: the total number of traced paths is capped', async () => {
    const f = fakeSources()
    const list = [0, 1, 2, 3].flatMap((k) => [310541, 380411, 308108].map((id) => ({ id, sourceAppliance: 'MP-X', ispName: `ISP ${k}`, disabled: false })))
    await discoverIspSites({ devices: [{ name: 'MP-X' }], config: { fromAppNeta: true }, maxPaths: 5, ...withPaths(f, list) })
    assert.equal(traced(f).length, 5)
  })
  test('one source failing keeps the other and reports the error', async () => {
    const f = fakeSources({ failAppNeta: true })
    const r = await discoverIspSites({ devices, config: { fromInterfaces: { attribute: '0x12c03' }, fromAppNeta: true }, ...f })
    assert.deepEqual(ispsForDevice({ name: 'EDGE-4-Atlanta' }, r.sites).map((i) => i.asn), [7922, 7018])
    assert.equal(r.errors.length, 1)
    assert.match(r.errors[0], /AppNeta/)
  })
  test('the names map is passed through', async () => {
    const body = structuredClone(spectrum.withValues)
    for (const m of body['model-response-list']['model-responses'].model) {
      for (const a of m.attribute) if (a['@id'] === '0x12c03') a.$ = a.$.replace(/\s*\(AS\d+\)/, '')
    }
    const f = fakeSources({ spectrumBody: body })
    const r = await discoverIspSites({ devices, config: { fromInterfaces: { attribute: '0x12c03', names: { Comcast: 7922 } } }, ...f })
    assert.deepEqual(ispsForDevice({ name: 'EDGE-4-Atlanta' }, r.sites).map((i) => i.asn), [7922], 'AT&T is not in the map')
  })
})
