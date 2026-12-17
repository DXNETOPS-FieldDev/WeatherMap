// Tests for the IODA region lookup (src/lib/regions.js) against the bundled boundaries
// (public/ioda-regions-us-ca.json, built from IODA's own /topo/region by scripts/build-ioda-regions.mjs).
// Region ids are IODA's: they must match the codes in IODA's geoasn events (Illinois 4441, Texas 4431 — seen in
// live events 2026-12-17).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { regionForPoint, regionContaining, regionByIso, parseRegions } from '../src/lib/regions.js'

const regions = parseRegions(JSON.parse(readFileSync(new URL('../public/ioda-regions-us-ca.json', import.meta.url))))

describe('the bundled region file', () => {
  test('51 US regions (50 states + DC) and 13 Canadian provinces/territories, unique ids', () => {
    assert.equal(regions.filter((r) => r.country === 'US').length, 51)
    assert.equal(regions.filter((r) => r.country === 'CA').length, 13)
    assert.equal(new Set(regions.map((r) => r.id)).size, regions.length)
  })

  test('ids are IODA region codes', () => {
    assert.equal(regionByIso(regions, 'US-IL').id, '4441')
    assert.equal(regionByIso(regions, 'US-TX').id, '4431')
  })
})

describe('regionForPoint (longitude, latitude)', () => {
  const at = (lon, lat) => regionForPoint(regions, lon, lat)?.iso ?? null
  const cases = [
    ['Chicago', -87.63, 41.88, 'US-IL'],
    ['Dallas', -96.8, 32.78, 'US-TX'],
    ['San Francisco', -122.42, 37.77, 'US-CA'],
    ['New York', -74.0, 40.71, 'US-NY'],
    ['Seattle', -122.33, 47.61, 'US-WA'],
    ['Miami', -80.19, 25.76, 'US-FL'],
    ['Washington DC', -77.04, 38.9, 'US-DC'],
    ['Honolulu', -157.86, 21.31, 'US-HI'],
    ['Anchorage', -149.9, 61.22, 'US-AK'],
    ['Toronto', -79.38, 43.65, 'CA-ON'],
    ['Montréal', -73.57, 45.5, 'CA-QC'],
    ['Vancouver', -123.12, 49.28, 'CA-BC'],
    // ~4 km apart, either side of the Missouri–Kansas line
    ['Kansas City, Missouri (downtown)', -94.5786, 39.0997, 'US-MO'],
    ['Kansas City, Kansas (city hall)', -94.6275, 39.1141, 'US-KS'],
  ]
  for (const [where, lon, lat, iso] of cases) {
    test(`${where} → ${iso}`, () => assert.equal(at(lon, lat), iso))
  }

  test('outside the US and Canada, or at sea: no region', () => {
    assert.equal(at(-99.13, 19.43), null)   // Mexico City
    assert.equal(at(-0.13, 51.51), null)    // London
    assert.equal(at(-40, 35), null)         // mid-Atlantic
  })

  test('a waterfront point just off the simplified coast still gets its region (nearest within 10 km)', () => {
    assert.equal(at(-80.17, 25.77), 'US-FL')      // Biscayne Bay, ~1 km off downtown Miami
  })

  test('a point 50 km out at sea gets no region', () => {
    assert.equal(at(-79.6, 25.77), null)          // Straits of Florida, ~55 km east of Miami
  })

  test('bad coordinates: no region, no throw', () => {
    assert.equal(regionForPoint(regions, null, 41), null)
    assert.equal(regionForPoint(regions, Number.NaN, 41), null)
  })

  test('no point of a 0.25° grid over the lower 48 is inside two regions', () => {
    let inside = 0
    const doubles = []
    for (let lat = 25; lat <= 49; lat += 0.25) {
      for (let lon = -124.5; lon <= -67; lon += 0.25) {
        const hits = regions.filter((r) => regionContaining([r], lon, lat))
        if (hits.length) inside++
        if (hits.length > 1) doubles.push(`${lon},${lat}: ${hits.map((h) => h.iso).join('+')}`)
      }
    }
    assert.ok(inside > 10000, `only ${inside} grid points inside any region`)
    assert.deepEqual(doubles, [])
  })
})
