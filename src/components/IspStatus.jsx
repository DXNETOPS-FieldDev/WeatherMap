import { clockTime, ispOutageDetail, ispOutageTitle } from '../lib/ispDisplay.js'

/**
 * The site's ISPs and whether IODA reports an outage for them. Always says something for a device with ISPs
 * configured: an outage, "no outage reported", or "unavailable", so no data never looks like "fine".
 */
export default function IspStatus({ isp }) {
  // Where each ISP came from ("WAN vni-0/0.0", "AppNeta first hop") when it was found, not configured.
  const names = isp.isps.map((i) => `${i.name} (AS${i.asn}${i.via ? `, ${i.via}` : ''})`).join(', ')
  const recovered = isp.recovered.length > 0 && (
    <><br /><small>Recovered: {isp.recovered.map((o) =>
      `${ispOutageTitle(o)}, ${clockTime(o.start)}–${clockTime(o.end)}`).join('; ')}</small></>
  )
  if (isp.status === 'outage') {
    return (
      <div className="isp-warning">
        <strong>ISP outage reported</strong>
        {isp.outages.map((o) => (
          <div key={o.key}>
            {ispOutageTitle(o)}
            <br /><small>{ispOutageDetail(o)}</small>
          </div>
        ))}
        {recovered}
      </div>
    )
  }
  if (isp.status === 'unavailable') {
    return (
      <div className="isp-status">
        <strong>ISP:</strong> {names}
        <br /><small>Outage data unavailable (IODA not reachable: {isp.error})</small>
      </div>
    )
  }
  return (
    <div className="isp-status">
      <strong>ISP:</strong> {names}
      <br /><small>No outage reported (IODA, checked {clockTime(isp.checkedAt)})</small>
      {recovered}
    </div>
  )
}
