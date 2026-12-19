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

export function toAsn(v) {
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
 * (`geoasn`) outage of one of its ISPs in the device's state/province or country (`regionOf(device)` → a region
 * `{ id, country }`, an IODA region code, or null).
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
      if (region === null) return false
      // regionOf may give a region ({ id, country }) or a bare code; a country-wide event ("7922-US") covers
      // every device in that country.
      const codes = typeof region === 'object' ? [region.id, region.country] : [region]
      return codes.some((c) => c != null && String(c) === String(o.region))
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

/**
 * Twenty large US networks always included in the query, whatever the sites use: the artifact rule needs to see
 * five or more networks fail together, and a site list naming one or two ISPs would never show it. On 18 Oct 2026
 * an IODA-side artifact cut Comcast's probing signal by 48%; without these it would have been shown as an outage.
 * They are the networks of the 90-day measurement (test/fixtures/ioda/us-20-isps-90d-events.json) and are never
 * reported themselves unless a site names them.
 */
export const REFERENCE_ASNS = [7922, 20115, 7018, 701, 22394, 22773, 209, 3356, 5650, 6128, 21928, 30036, 7029,
  11426, 10796, 12271, 20001, 174, 6461, 12083]

export const LOOKBACK_MS = 24 * 3600 * 1000      // events of the last day: active ones, and recently recovered ones
const SIGNAL_BASELINE_MS = 6 * 3600 * 1000       // signal history before an event to take its baseline from
const MAX_SIGNAL_REQUESTS = 20                   // per refresh, so a noisy day can't fan out into many requests

async function defaultFetchJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`IODA HTTP ${res.status}`)
  return res.json()
}

/**
 * The ISP outages for these devices, from IODA: `{ outages, recovered }`, each a list of events (see
 * parseIodaEvents) with their signal `drop` added. `outages` pass the three-part rule (selectOutages);
 * `recovered` ended within the last day and also dropped at least MIN_DROP and were not artifacts.
 * Only networks named in `sites` are reported. Throws if IODA can't be reached or answers with an error; a
 * single signal that can't be fetched only hides that event.
 */
export async function fetchIspOutages({
  devices, sites, regions, lookup, now = Date.now(), fetchJson = defaultFetchJson,
  referenceAsns = REFERENCE_ASNS, minDrop = MIN_DROP,
}) {
  const codes = iodaCodes(devices, sites, regions, lookup)
  if (!codes.asn.length) return { outages: [], recovered: [] }
  const from = Math.floor((now - LOOKBACK_MS) / 1000)
  const until = Math.floor(now / 1000)
  const requests = [
    ...batches([...codes.asn, ...referenceAsns.map(String)]).map((b) => ['asn', b]),
    ...batches(codes.geoasn).map((b) => ['geoasn', b]),
  ]
  const responses = await Promise.all(requests.map(([type, b]) => fetchJson(
    `${IODA_BASE}/outages/events?entityType=${type}&entityCode=${b.join(',')}&from=${from}&until=${until}&limit=1000`,
  )))
  const events = responses.flatMap(parseIodaEvents)

  const wanted = new Set([...codes.asn.map((c) => `asn/${c}`), ...codes.geoasn.map((c) => `geoasn/${c}`)])
  const candidates = events.filter((e) => wanted.has(`${e.entityType}/${e.entityCode}`)
    && (isActive(e, now) || now - e.end <= LOOKBACK_MS) && !isArtifact(e, events))
    .sort((a, b) => b.end - a.end)
    .slice(0, MAX_SIGNAL_REQUESTS)

  const drops = new Map()
  await Promise.all(candidates.map(async (e) => {
    const sFrom = Math.floor((e.start - SIGNAL_BASELINE_MS) / 1000)
    try {
      const sig = await fetchJson(`${IODA_BASE}/signals/raw/${e.entityType}/${e.entityCode}`
        + `?from=${sFrom}&until=${until}&datasource=${encodeURIComponent(e.source)}`)
      drops.set(e, signalDrop(sig, e))
    } catch (err) {
      console.warn(`IODA signal for ${e.entityType}/${e.entityCode} (${e.source}) failed:`, err.message)
    }
  }))
  const withDrop = (e) => ({ ...e, drop: drops.get(e) })
  const dropOf = (e) => drops.get(e) ?? null
  const outages = selectOutages(candidates, { now, dropOf, minDrop }).map(withDrop)
  const recovered = recentlyRecovered(candidates.filter((e) => (dropOf(e) ?? -1) >= minDrop), { now, withinMs: LOOKBACK_MS })
    .map(withDrop)
  return { outages, recovered }
}

/**
 * Events for the same network (and region) from several sources → one entry per outage:
 * `{ key, asn, ispName, regionName, start, end, drop, sources }` — earliest start, latest end, biggest drop.
 * `regionName` is null for a network-wide outage.
 */
function groupEvents(events, isps) {
  const byKey = new Map()
  for (const e of events) {
    const key = `${e.entityType}/${e.entityCode}`
    const g = byKey.get(key)
    if (!g) {
      const isp = isps.find((i) => i.asn === e.asn)
      byKey.set(key, { key, asn: e.asn, ispName: isp?.name || `AS${e.asn}`, regionName: e.entityType === 'geoasn' ? e.regionName : null,
        start: e.start, end: e.end, drop: e.drop ?? null, sources: [e.source] })
      continue
    }
    g.start = Math.min(g.start, e.start)
    g.end = Math.max(g.end, e.end)
    if (e.drop != null && (g.drop == null || e.drop > g.drop)) g.drop = e.drop
    if (!g.sources.includes(e.source)) g.sources.push(e.source)
  }
  return [...byKey.values()].sort((a, b) => a.start - b.start)
}

/**
 * Map of device id → what its popup and marker show, for every device with ISPs configured:
 *   `{ status: 'outage' | 'ok' | 'unavailable', isps, outages, recovered, checkedAt, error }`
 * `data` is null before the first IODA answer (nothing shown yet), `{ error }` when IODA failed, or
 * `{ outages, recovered, at }` from fetchIspOutages plus the time it answered.
 */
export function ispStatusForDevices(devices, data, sites, regionOf) {
  const out = new Map()
  if (!data) return out
  const hit = data.error ? null : correlateIspOutages(devices, data.outages, sites, regionOf)
  const rec = data.error ? null : correlateIspOutages(devices, data.recovered, sites, regionOf)
  for (const d of devices) {
    const isps = ispsForDevice(d, sites)
    if (!isps.length) continue
    if (data.error) {
      out.set(d.id, { status: 'unavailable', isps, outages: [], recovered: [], checkedAt: null, error: data.error })
      continue
    }
    const outages = groupEvents(hit.get(d.id) || [], isps)
    const recovered = groupEvents(rec.get(d.id) || [], isps)
    out.set(d.id, { status: outages.length ? 'outage' : 'ok', isps, outages, recovered, checkedAt: data.at, error: null })
  }
  return out
}

/** Distinct ISP outages across these devices (each `{ isp }` from ispStatusForDevices), for the menu label. */
export function ispOutageCount(devices) {
  const keys = new Set()
  for (const d of devices) for (const o of d.isp?.outages || []) keys.add(o.key)
  return keys.size
}
