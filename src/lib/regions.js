/**
 * Which IODA region (US state / Canadian province) a point is in, from the boundaries bundled in
 * public/ioda-regions-us-ca.json (built from IODA's own /topo/region by scripts/build-ioda-regions.mjs, so the
 * ids are the codes IODA uses in its geoasn events: Illinois = 4441, Texas = 4431).
 *
 * Coordinates are [longitude, latitude]. Each region's `coordinates` is a MultiPolygon: polygons of rings, the
 * first ring the outline and any others holes.
 */

const finite = (v) => typeof v === 'number' && Number.isFinite(v)

function bboxOf(coordinates) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const poly of coordinates) {
    for (const [x, y] of poly[0] || []) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return [minX, minY, maxX, maxY]
}

/** The bundled file's JSON → `[{ id, name, iso, country, coordinates, bbox }]`; anything malformed is skipped. */
export function parseRegions(json) {
  const list = Array.isArray(json?.regions) ? json.regions : []
  return list
    .filter((r) => r && typeof r.id === 'string' && typeof r.iso === 'string' && Array.isArray(r.coordinates))
    .map((r) => ({ id: r.id, name: r.name, iso: r.iso, country: r.country, coordinates: r.coordinates, bbox: bboxOf(r.coordinates) }))
}

function inRing(ring, x, y) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** The region whose (simplified) outline contains (lon, lat), or null. */
export function regionContaining(regions, lon, lat) {
  if (!finite(lon) || !finite(lat)) return null
  for (const r of regions) {
    const [minX, minY, maxX, maxY] = r.bbox
    if (lon < minX || lon > maxX || lat < minY || lat > maxY) continue
    for (const poly of r.coordinates) {
      if (poly[0] && inRing(poly[0], lon, lat) && !poly.slice(1).some((hole) => inRing(hole, lon, lat))) return r
    }
  }
  return null
}

export const NEAREST_MAX_KM = 10
const KM_PER_DEG = 111.32

// Distance in km from a point to a segment, on a local flat projection (fine at these distances).
function segmentKm(px, py, [ax, ay], [bx, by], kx) {
  const x1 = (ax - px) * kx
  const y1 = ay - py
  const x2 = (bx - px) * kx
  const y2 = by - py
  const dx = x2 - x1
  const dy = y2 - y1
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len2)) : 0
  return Math.hypot(x1 + t * dx, y1 + t * dy) * KM_PER_DEG
}

/**
 * The region containing (lon, lat); failing that, the nearest region within `maxKm` (a waterfront site can fall
 * just outside a simplified coastline — downtown Miami does); else null (outside the US and Canada, out at sea,
 * or bad coordinates). Known limit: a site just across a land border (e.g. Tijuana) gets the US/Canadian region;
 * the per-site `region` override corrects it.
 */
export function regionForPoint(regions, lon, lat, maxKm = NEAREST_MAX_KM) {
  const inside = regionContaining(regions, lon, lat)
  if (inside || !finite(lon) || !finite(lat)) return inside
  const kx = Math.cos((lat * Math.PI) / 180)
  const padDeg = maxKm / KM_PER_DEG / Math.max(kx, 0.1)
  let best = null
  let bestKm = maxKm
  for (const r of regions) {
    const [minX, minY, maxX, maxY] = r.bbox
    if (lon < minX - padDeg || lon > maxX + padDeg || lat < minY - padDeg || lat > maxY + padDeg) continue
    for (const poly of r.coordinates) {
      const ring = poly[0] || []
      for (let i = 1; i < ring.length; i++) {
        const km = segmentKm(lon, lat, ring[i - 1], ring[i], kx)
        if (km <= bestKm) { bestKm = km; best = r }
      }
    }
  }
  return best
}

/** The region with an ISO 3166-2 code such as "US-IL" (case-insensitive), or null. For the per-site override. */
export function regionByIso(regions, iso) {
  const want = String(iso || '').trim().toUpperCase()
  return regions.find((r) => r.iso.toUpperCase() === want) || null
}
