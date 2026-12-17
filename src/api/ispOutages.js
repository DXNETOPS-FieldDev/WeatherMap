/**
 * ISP outages for the sites on the map, from IODA (Internet Outage Detection and Analysis, Georgia Tech):
 * https://api.ioda.inetintel.cc.gatech.edu/v2 — free, no key. Answers "is my site's ISP down?".
 *
 * Which ISPs serve which devices comes from runtime-config (`ispOutages.sites`): the admin lists each site's
 * networks by AS number. IODA reports outages per network (`asn/<n>`) and per network within a region
 * (`geoasn/<n>-<region>`, e.g. "COGECO-PEER1 -- Texas"). A regional outage is NOT returned by a query for the
 * network as a whole (measured 2026-12-17), so both kinds are asked for explicitly.
 *
 * IODA flags a lot that is not a customer-visible outage (measured on 90 days of events for 20 large US ISPs,
 * none of them a real ISP-wide outage). An event is shown only if (see selectOutages):
 *   1. it is active now — IODA has no "ongoing" flag; an ongoing event's duration runs to the query time;
 *   2. the network's signal dropped at least 20% below its own recent baseline (signals/raw);
 *   3. it is not an IODA-side artifact: one source, the same minute, five or more unrelated networks.
 *
 * Limits: IODA sees networks going dark (unreachable, routes withdrawn), not service failures on networks that
 * stay reachable — it did not see AT&T's 22 Feb 2024 mobile outage. Its data is "Copyright Georgia Tech
 * Research Corporation, All Rights Reserved": fine for a proof of concept, to be cleared before a release.
 */

export const IODA_BASE = 'https://api.ioda.inetintel.cc.gatech.edu/v2'
export const MIN_DROP = 0.2
const ACTIVE_TOLERANCE_MS = 10 * 60 * 1000      // an ongoing event ends at the query time (5–10 min bins)
const ARTIFACT_WINDOW_MS = 15 * 60 * 1000
const ARTIFACT_MIN_NETWORKS = 5                  // the event's own network included
const CONFIRM_WINDOW_MS = 60 * 60 * 1000          // a second source must see the drop START at about the same time
const MAX_CODES_PER_REQUEST = 20                 // IODA: up to 20 entity codes per filter

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function parseLocation(location, locationName) {
  const [type, code = ''] = String(location || '').split('/')
  const name = typeof locationName === 'string' ? locationName : ''
  if (type === 'asn') return { entityType: type, entityCode: code, asn: toAsn(code), region: null, regionName: null }
  if (type === 'geoasn') {
    const dash = code.indexOf('-')
    const regionName = name.includes(' -- ') ? name.split(' -- ').slice(1).join(' -- ') : null
    return { entityType: type, entityCode: code, asn: toAsn(code.slice(0, dash)), region: code.slice(dash + 1) || null, regionName }
  }
  return { entityType: type || 'unknown', entityCode: code, asn: null, region: code || null, regionName: name || null }
}

/**
 * IODA `outages/events` response → `[{ entityType, entityCode, asn, region, regionName, name, source,
 * start, end, durationS, score }]` with times in epoch ms. Throws on an IODA error (e.g. a window over 28 days).
 */
export function parseIodaEvents(resp) {
  if (resp?.error) throw new Error(`IODA: ${resp.error}`)
  const data = Array.isArray(resp?.data) ? resp.data : []
  const events = []
  for (const e of data) {
    const start = finite(e?.start)
    const durationS = finite(e?.duration)
    if (start === null || durationS === null) continue
    events.push({
      ...parseLocation(e.location, e.location_name),
      name: e.location_name || e.location,
      source: e.datasource || 'unknown',
      start: start * 1000,
      end: (start + durationS) * 1000,
      durationS,
      score: finite(e.score),
    })
  }
  return events
}

/** True while the event is ongoing: its end is the query time (give or take one data bin). */
export function isActive(event, now) {
  return event.end >= now - ACTIVE_TOLERANCE_MS
}

/**
 * How far the network fell below its own baseline during the event, 0–1, from an IODA `signals/raw`
 * response for the same network and source: 1 − (lowest value during the event ÷ median value before it).
 * null when there's no usable signal before or during the event (unknown, not "no drop").
 */
export function signalDrop(signalResp, event) {
  const s = signalResp?.data?.[0]?.[0]
  if (!s || !Array.isArray(s.values) || !finite(s.from) || !finite(s.step)) return null
  const before = []
  const during = []
  s.values.forEach((v, i) => {
    if (finite(v) === null) return
    const t = (s.from + i * s.step) * 1000
    if (t < event.start) before.push(v)
    else if (t <= event.end) during.push(v)
  })
  if (!before.length || !during.length) return null
  const sorted = [...before].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const baseline = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  if (!(baseline > 0)) return null
  return Math.max(0, 1 - Math.min(...during) / baseline)
}

/**
 * An IODA-side artifact: no other source saw this network go down at about the same time (an event from another
 * source STARTING within an hour — Optus's two sources started 5 minutes apart; a two-week routing event that
 * began days earlier, as Charter had on 18 Oct, confirms nothing), and the same source reported events
 * for five or more networks (this one included) starting within 15 minutes — unrelated ISPs don't fail in
 * the same minute. Seen on 18 Oct 2026 (all 20 US ISPs, active probing) and 17 Nov 2026 (5 ISPs, telescope).
 */
export function isArtifact(event, allEvents) {
  const confirmed = allEvents.some((o) => o !== event && o.entityCode === event.entityCode
    && o.entityType === event.entityType && o.source !== event.source
    && Math.abs(o.start - event.start) <= CONFIRM_WINDOW_MS)
  if (confirmed) return false
  const networks = new Set()
  for (const o of allEvents) {
    if (o.source === event.source && Math.abs(o.start - event.start) <= ARTIFACT_WINDOW_MS) {
      networks.add(`${o.entityType}/${o.entityCode}`)
    }
  }
  return networks.size >= ARTIFACT_MIN_NETWORKS
}

/** The events to show: active now, dropped ≥ minDrop (via `dropOf(event)`, null = unknown), not artifacts. */
export function selectOutages(events, { now, dropOf, minDrop = MIN_DROP }) {
  return events.filter((e) => {
    if (!isActive(e, now) || isArtifact(e, events)) return false
    const drop = dropOf(e)
    return drop !== null && drop !== undefined && drop >= minDrop
  })
}

/** Events that have ended within `withinMs`, newest first — shown as "recovered" so a short one isn't missed. */
export function recentlyRecovered(events, { now, withinMs }) {
  return events
    .filter((e) => !isActive(e, now) && e.end <= now && now - e.end <= withinMs)
    .sort((a, b) => b.end - a.end)
}

function toAsn(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : null
  const m = /^\s*(?:AS)?(\d+)\s*$/i.exec(String(v ?? ''))
  return m ? Number(m[1]) : null
}

/**
 * runtime-config `ispOutages.sites` → `[{ match, region, isps: [{ asn, name }] }]`. `match` is a device name, or
 * a prefix ending in `*` ("CHI-*"); ASNs may be written 7922 or "AS7922"; `region` is an optional ISO 3166-2 code
 * ("US-IL") that overrides the region found from the device's coordinates. Broken entries are dropped.
 */
export function parseIspSites(sites) {
  if (!Array.isArray(sites)) return []
  const out = []
  for (const s of sites) {
    const match = typeof s?.match === 'string' ? s.match.trim() : ''
    const isps = (Array.isArray(s?.isps) ? s.isps : [])
      .map((i) => ({ asn: toAsn(i?.asn), name: typeof i?.name === 'string' && i.name.trim() ? i.name.trim() : null }))
      .filter((i) => i.asn !== null)
      .map((i) => ({ asn: i.asn, name: i.name || `AS${i.asn}` }))
    const region = typeof s?.region === 'string' && s.region.trim() ? s.region.trim().toUpperCase() : null
    if (match && isps.length) out.push({ match, region, isps })
  }
  return out
}

const matches = (pattern, name) => {
  const p = pattern.toLowerCase()
  const n = String(name || '').toLowerCase()
  return p.endsWith('*') ? n.startsWith(p.slice(0, -1)) : n === p
}

/** The ISPs configured for a device: every site entry whose match fits its name, without duplicates. */
export function ispsForDevice(device, sites) {
  const byAsn = new Map()
  for (const s of sites) {
    if (!matches(s.match, device?.name)) continue
    for (const i of s.isps) if (!byAsn.has(i.asn)) byAsn.set(i.asn, i)
  }
  return [...byAsn.values()]
}

/**
 * Map of device id → outages affecting it: an ISP-wide (`asn`) outage of one of its ISPs, or a regional
 * (`geoasn`) outage of one of its ISPs in the device's region (`regionOf(device)` → IODA region code or null).
 */
export function correlateIspOutages(devices, outages, sites, regionOf) {
  const out = new Map()
  for (const d of devices) {
    const asns = new Set(ispsForDevice(d, sites).map((i) => i.asn))
    if (!asns.size) continue
    let region
    const hits = outages.filter((o) => {
      if (!asns.has(o.asn)) return false
      if (o.entityType === 'asn') return true
      if (o.entityType !== 'geoasn') return false
      if (region === undefined) region = regionOf(d) ?? null
      return region !== null && String(region) === String(o.region)
    })
    if (hits.length) out.set(d.id, hits)
  }
  return out
}

/**
 * The IODA region of a device: the `region` override of the first matching site entry that names a known region,
 * else `lookup(device)` (the coordinate lookup, src/lib/regions.js), else null.
 */
export function regionForDevice(device, sites, regions, lookup) {
  for (const s of sites) {
    if (!s.region || !matches(s.match, device?.name)) continue
    const r = regions.find((x) => x.iso.toUpperCase() === s.region)
    if (r) return r
  }
  return lookup(device) || null
}

/**
 * The IODA entity codes to ask about for these devices: `asn` — each configured ISP network; `geoasn` — each ISP
 * in each device's region ("7922-4441") and country ("7922-US"). A regional outage is not returned by a query
 * for the network as a whole (measured 2026-12-17), so the regional codes must be asked for explicitly.
 */
export function iodaCodes(devices, sites, regions, lookup) {
  const asn = new Set()
  const geoasn = new Set()
  for (const d of devices) {
    const isps = ispsForDevice(d, sites)
    if (!isps.length) continue
    const r = regionForDevice(d, sites, regions, lookup)
    for (const i of isps) {
      asn.add(String(i.asn))
      if (r) {
        geoasn.add(`${i.asn}-${r.id}`)
        if (r.country) geoasn.add(`${i.asn}-${r.country}`)
      }
    }
  }
  return { asn: [...asn], geoasn: [...geoasn] }
}

/** Split a list of entity codes into IODA-sized batches (≤ 20 per request). */
export function batches(codes, size = MAX_CODES_PER_REQUEST) {
  const unique = [...new Set(codes)]
  const out = []
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size))
  return out
}
