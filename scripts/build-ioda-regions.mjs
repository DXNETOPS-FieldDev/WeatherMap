#!/usr/bin/env node
// Build public/ioda-regions-us-ca.json — US state and Canadian province boundaries with IODA's own region ids,
// so the ISP Outages layer can tell which IODA region (e.g. Illinois = 4441) a device is in.
//
// Input: IODA's region topology, https://api.ioda.inetintel.cc.gatech.edu/v2/topo/region (≈14 MB gzipped,
// 37 MB of JSON: Natural Earth 1:10m admin-1 regions, public domain, with IODA's ids in properties.id).
// Download it once, then:
//
//     curl -s --compressed -o /tmp/ioda-topo-region.json https://api.ioda.inetintel.cc.gatech.edu/v2/topo/region
//     node scripts/build-ioda-regions.mjs /tmp/ioda-topo-region.json
//
// The topology shares each border between the two regions it separates (TopoJSON arcs). Each arc is simplified
// once (Douglas–Peucker), so neighbouring regions keep exactly the same border: no gaps, no overlaps. Arcs used by
// two selected regions are internal borders and keep more detail; arcs used once are coast or the Mexican border.

import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const COUNTRIES = ['US', 'CA']
const BORDER_TOLERANCE_DEG = 0.02   // ≈ 2 km on borders shared by two regions: these decide which state a site is in
const OUTER_TOLERANCE_DEG = 0.04    // ≈ 4 km on coastlines and the Mexican border (one region only); waterfront sites use the nearest-region fallback
const MIN_ISLAND_DEG2 = 0.002      // drop polygons smaller than this (≈ 5 × 5 km) unless it is the region's main one (keeps Manhattan, Montréal)
const DECIMALS = 3             // ≈ 100 m

const [input, output = new URL('../public/ioda-regions-us-ca.json', import.meta.url)] = process.argv.slice(2)
if (!input) {
  console.error('usage: node scripts/build-ioda-regions.mjs <topo-region.json> [output.json]')
  process.exit(1)
}

let buf = readFileSync(input)
if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf)
const root = JSON.parse(buf.toString('utf8'))
const topo = root?.data?.topology ?? root
if (topo?.type !== 'Topology' || topo.transform) throw new Error('expected an unquantized TopoJSON Topology')
const objects = Object.values(topo.objects)
if (objects.length !== 1) throw new Error(`expected one object, got ${objects.length}`)

// Douglas–Peucker on one polyline (first and last points kept, so shared arc ends still meet).
function simplify(points, tol) {
  if (points.length < 3) return points
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    const [ax, ay] = points[a]
    const [bx, by] = points[b]
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy)
    let maxD = -1
    let idx = -1
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i]
      const d = len ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / len : Math.hypot(px - ax, py - ay)
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > tol) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return points.filter((_, i) => keep[i])
}

const round = (v) => Number(v.toFixed(DECIMALS))
const selected = objects[0].geometries.filter((g) => COUNTRIES.includes(g.properties?.iso2cc))
const arcUse = new Map()
const countArcs = (a) => a.forEach((v) => (Array.isArray(v) ? countArcs(v) : arcUse.set(v < 0 ? ~v : v, (arcUse.get(v < 0 ? ~v : v) || 0) + 1)))
selected.forEach((g) => countArcs(g.arcs))
const arcCache = new Map()
function arc(i) {
  const k = i < 0 ? ~i : i
  const tol = arcUse.get(k) > 1 ? BORDER_TOLERANCE_DEG : OUTER_TOLERANCE_DEG
  if (!arcCache.has(k)) arcCache.set(k, simplify(topo.arcs[k], tol).map(([x, y]) => [round(x), round(y)]))
  const pts = arcCache.get(k)
  return i < 0 ? [...pts].reverse() : pts
}
function ring(arcIdxs) {
  const out = []
  for (const i of arcIdxs) {
    const pts = arc(i)
    out.push(...(out.length ? pts.slice(1) : pts))   // consecutive arcs share their joining point
  }
  return out
}

let inPoints = 0
let outPoints = 0
const ringArea = (r) => Math.abs(r.reduce((s, [x1, y1], i) => {
  const [x2, y2] = r[(i + 1) % r.length]
  return s + x1 * y2 - x2 * y1
}, 0)) / 2
const regions = []
for (const g of selected) {
  const p = g.properties || {}
  const polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []
  let coordinates = polys
    .map((rings) => rings.map(ring).filter((r) => r.length >= 4))
    .filter((rings) => rings.length)
  const largest = Math.max(...coordinates.map((rings) => ringArea(rings[0])))
  coordinates = coordinates.filter((rings) => ringArea(rings[0]) >= MIN_ISLAND_DEG2 || ringArea(rings[0]) === largest)
  for (const rings of polys) for (const r of rings) for (const i of r) inPoints += topo.arcs[i < 0 ? ~i : i].length
  for (const rings of coordinates) for (const r of rings) outPoints += r.length
  regions.push({ id: String(p.id), name: p.name, iso: p.iso_3166_2, country: p.iso2cc, coordinates })
}
regions.sort((a, b) => a.iso.localeCompare(b.iso))

const out = {
  source: 'IODA v2 /topo/region (Natural Earth 1:10m admin-1, public domain), US states and Canadian provinces; '
    + `simplified (shared borders ${BORDER_TOLERANCE_DEG}°, coast ${OUTER_TOLERANCE_DEG}°, islands under `
    + `${MIN_ISLAND_DEG2} deg² dropped, ${DECIMALS} decimals) by scripts/build-ioda-regions.mjs`,
  generated: new Date().toISOString().slice(0, 10),
  regions,
}
writeFileSync(output, JSON.stringify(out) + '\n')
console.log(`${regions.length} regions (${COUNTRIES.join(', ')}), ${inPoints} → ${outPoints} ring points, `
  + `${Buffer.byteLength(JSON.stringify(out))} bytes → ${output instanceof URL ? output.pathname : output}`)
