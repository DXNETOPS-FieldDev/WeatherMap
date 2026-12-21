/**
 * Where a device's ISPs come from, besides the hand-written `ispOutages.sites`:
 *
 *   - a Spectrum attribute on the device or its interfaces (`ispOutages.fromInterfaces.attribute`, e.g. 0x12c03,
 *     User Asset Description). Port models are named `<device>_<ifName>`, so each value is tied to its device.
 *     The value holds AS numbers ("ISP: Comcast (AS7922)") or names listed in `fromInterfaces.names`.
 *   - AppNeta (`ispOutages.fromAppNeta`): the first public network on each Monitoring Point's traceroutes, i.e.
 *     the ISP its traffic actually leaves through. AppNeta's own `ispName` has no AS number and on some paths
 *     disagrees with the first hop (measured 2026-12-18), so the hop is used.
 *
 * Both give site entries keyed by the device's exact name (`{ match, region: null, isps: [{ asn, name, via }] }`),
 * so only the edge device that carries the ISP shows it; other devices at the site do not.
 */
import { toAsn } from './ispOutages.js'

export const MAX_TRACED_PATHS = 60          // per refresh; each costs one or two AppNeta requests
export const PATHS_PER_GROUP = 3            // candidates tried per Monitoring Point and ISP name
const TRACE_CONCURRENCY = 6

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A Spectrum attribute id ("0x12c03"). It is written into an XML query, so nothing else is accepted. */
export function isAttributeId(v) {
  return typeof v === 'string' && /^0x[0-9a-f]+$/i.test(v)
}

/**
 * The ISPs written in one field: every "AS<n>" (named by the text just before it, without an "ISP:" label), or,
 * when there is none, every name of the `names` map ({ "Comcast": 7922 }) found as a whole word. → [{ asn, name }]
 */
export function parseIspValue(value, names = {}) {
  if (typeof value !== 'string') return []
  const text = value.trim()
  if (!text || text === '*not-set*') return []
  const out = new Map()
  const asRe = /\bAS\s?(\d{1,10})\b/gi
  let m
  let last = 0
  while ((m = asRe.exec(text))) {
    const asn = toAsn(m[1])
    const before = text.slice(last, m.index).split(/[;,/|]/).pop()
      .replace(/^\s*ISP\s*:/i, '').replace(/[\s(\-:]+$/, '').trim()
    last = m.index + m[0].length
    if (asn && !out.has(asn)) out.set(asn, { asn, name: before || `AS${asn}` })
  }
  if (out.size) return [...out.values()]
  const found = []
  for (const [name, asnValue] of Object.entries(names || {})) {
    const asn = toAsn(asnValue)
    if (!asn || !name.trim()) continue
    const hit = new RegExp(`(^|[^a-z0-9])${escapeRe(name.trim())}(?=$|[^a-z0-9])`, 'i').exec(text)
    if (hit) found.push({ at: hit.index, asn, name: name.trim() })
  }
  for (const f of found.sort((a, b) => a.at - b.at)) if (!out.has(f.asn)) out.set(f.asn, { asn: f.asn, name: f.name })
  return [...out.values()]
}

/** Spectrum POST restful/models response → [{ name, value }] for models that carry `attr`. */
export function parseSpectrumModels(json, attr) {
  const list = json?.['model-response-list']?.['model-responses']?.model
  if (!list) return []
  const out = []
  for (const m of Array.isArray(list) ? list : [list]) {
    const attrs = Array.isArray(m?.attribute) ? m.attribute : [m?.attribute]
    const get = (id) => attrs.find((a) => a?.['@id'] === id)?.$
    const name = get('0x1006e')
    const value = get(attr)
    if (typeof name === 'string' && typeof value === 'string') out.push({ name, value })
  }
  return out
}

function toSites(byDevice) {
  return [...byDevice].map(([match, isps]) => ({ match, region: null, isps: [...isps.values()] }))
}

function addIsp(byDevice, device, isp) {
  if (!byDevice.has(device)) byDevice.set(device, new Map())
  const isps = byDevice.get(device)
  if (!isps.has(isp.asn)) isps.set(isp.asn, isp)
}

/** Rows from parseSpectrumModels → site entries for the devices on the map (longest matching device name). */
export function ispSitesFromSpectrum(rows, deviceNames, names = {}) {
  const devices = [...new Set(deviceNames.filter(Boolean))].sort((a, b) => b.length - a.length)
  const byDevice = new Map()
  for (const row of [...rows].sort((a, b) => a.name.localeCompare(b.name))) {
    const lname = row.name.toLowerCase()
    let device = devices.find((d) => d.toLowerCase() === lname)
    let via = 'device'
    if (!device) {
      device = devices.find((d) => lname.startsWith(`${d.toLowerCase()}_`))
      if (!device) continue
      via = `WAN ${row.name.slice(device.length + 1)}`
    }
    for (const i of parseIspValue(row.value, names)) addIsp(byDevice, device, { ...i, via })
  }
  return toSites(byDevice)
}

/**
 * AppNeta v3/path inventory → the paths to trace, grouped: one group per Monitoring Point on the map and AppNeta ISP
 * name, holding up to `perGroup` of its paths in inventory order (disabled ones left out). The first path whose
 * trace reaches a public network answers for its group; the others are only tried when the earlier ones give
 * nothing (no traceroute, or a route that stays private).
 */
export function pickTraceGroups(paths, deviceNames, perGroup = PATHS_PER_GROUP) {
  const onMap = new Set(deviceNames.filter(Boolean).map((n) => n.toLowerCase()))
  const groups = new Map()
  for (const p of Array.isArray(paths) ? paths : []) {
    if (!p || p.disabled || !onMap.has(String(p.sourceAppliance || '').toLowerCase())) continue
    const key = `${p.sourceAppliance.toLowerCase()}|${p.ispName ?? ''}`
    if (!groups.has(key)) groups.set(key, [])
    const g = groups.get(key)
    if (g.length < perGroup) g.push(p)
  }
  return [...groups.values()]
}

/** v3/path/{id}/traceRoute → the record time of the most recently seen route, or null when there is none. */
export function latestRecordTime(list) {
  if (!Array.isArray(list) || !list.length) return null
  const rec = list.reduce((a, b) => ((b?.lastSeen ?? 0) > (a?.lastSeen ?? 0) ? b : a))
  const times = (rec?.traceRouteRecordTimes || []).filter((t) => Number.isFinite(t))
  return times.length ? Math.max(...times) : null
}

/** v3/traceRoute/{id}/{time} → { asn, name } of the first hop on a public network, or null. */
export function firstPublicHop(detail) {
  for (const h of Array.isArray(detail?.hops) ? detail.hops : []) {
    const n = h?.network
    if (n?.type === 'public' && Number.isInteger(n.asn) && n.asn > 0) return { asn: n.asn, name: n.name || `AS${n.asn}` }
  }
  return null
}

async function pool(items, size, fn) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  }))
}

async function firstHopOf(p, appnetaJson) {
  try {
    const t = latestRecordTime(await appnetaJson(`v3/path/${p.id}/traceRoute`))
    return t === null ? null : firstPublicHop(await appnetaJson(`v3/traceRoute/${p.id}/${t}`))
  } catch (e) {
    console.warn(`AppNeta traceroute for path ${p.id} failed:`, e.message)
    return null
  }
}

async function appnetaSites(names, appnetaJson, { maxPaths, perGroup }) {
  const groups = pickTraceGroups(await appnetaJson('v3/path'), names, perGroup)
  const byLower = new Map(names.map((n) => [n.toLowerCase(), n]))
  const byDevice = new Map()
  let budget = maxPaths                      // paths traced this refresh, across all groups
  await pool(groups, TRACE_CONCURRENCY, async (group) => {
    for (const p of group) {
      if (budget <= 0) return
      budget--
      const hop = await firstHopOf(p, appnetaJson)
      if (hop) {
        addIsp(byDevice, byLower.get(p.sourceAppliance.toLowerCase()), { ...hop, via: 'AppNeta first hop' })
        return
      }
    }
  })
  return toSites(byDevice)
}

/**
 * Site entries from the sources switched on in `config` (runtime-config `ispOutages`) → `{ sites, errors }`.
 * `spectrumSearch(attr)` and `appnetaJson(path)` do the requests (src/api/spectrum.js, src/api/appneta.js).
 * A source that fails adds a message to `errors` and leaves the other one standing.
 */
export async function discoverIspSites({
  devices, config = {}, spectrumSearch, appnetaJson, maxPaths = MAX_TRACED_PATHS, perGroup = PATHS_PER_GROUP,
}) {
  const names = [...new Set((devices || []).map((d) => d?.name).filter(Boolean))]
  const sites = []
  const errors = []
  const jobs = []
  const attr = config.fromInterfaces?.attribute
  if (attr != null && attr !== '') {
    if (!isAttributeId(attr)) {
      errors.push(`ispOutages.fromInterfaces.attribute "${attr}" is not a Spectrum attribute id (0x…)`)
    } else {
      jobs.push(spectrumSearch(attr)
        .then((json) => sites.push(...ispSitesFromSpectrum(parseSpectrumModels(json, attr), names, config.fromInterfaces.names)))
        .catch((e) => errors.push(`Spectrum: ${e.message}`)))
    }
  }
  if (config.fromAppNeta === true && names.length) {
    jobs.push(appnetaSites(names, appnetaJson, { maxPaths, perGroup })
      .then((s) => sites.push(...s))
      .catch((e) => errors.push(`AppNeta: ${e.message}`)))
  }
  await Promise.all(jobs)
  return { sites, errors }
}
