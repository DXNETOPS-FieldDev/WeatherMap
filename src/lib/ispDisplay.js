/**
 * Wording of the popup's ISP line, for the grouped outages from ispStatusForDevices (src/api/ispOutages.js).
 */

const SOURCE_LABELS = {
  bgp: 'routing (BGP)',
  'ping-slash24': 'active probing',
  'merit-nt': 'telescope',
  gtr: 'Google traffic',
}

/** IODA's data-source id → plain words; an unknown one is shown as it is. */
export function sourceLabel(source) {
  return SOURCE_LABELS[source] || source
}

/** "Comcast (AS7922) — Illinois", or "— network-wide" when the whole network is affected. */
export function ispOutageTitle(o) {
  return `${o.ispName} (AS${o.asn}) — ${o.regionName || 'network-wide'}`
}

/** "since 10:42 · signal down 62% · IODA: routing (BGP), active probing". An unknown drop is left out. */
export function ispOutageDetail(o, formatTime = clockTime) {
  const parts = [`since ${formatTime(o.start)}`]
  if (typeof o.drop === 'number') parts.push(`signal down ${Math.round(o.drop * 100)}%`)
  parts.push(`IODA: ${o.sources.map(sourceLabel).join(', ')}`)
  return parts.join(' · ')
}

/** Local time for today, date and time otherwise. */
export function clockTime(ms) {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
