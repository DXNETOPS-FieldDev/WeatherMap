import { useMemo } from 'react'
import { Marker, Tooltip } from 'react-leaflet'
import L from 'leaflet'
import { topDeviceSeverity, topComponentSeverity } from '../api/spectrum.js'
import TabbedPopup from './TabbedPopup.jsx'
import { deviceTooltipLines } from '../lib/deviceTooltip.js'

// Marker dot color follows the device's own alarm severity. A small corner
// badge is added when the device has *component* (interface) alarms — same
// visual convention as topology / OneClick: device-fine + subcomponent-issue
// reads as "green disc with a colored dot" rather than turning the whole
// marker orange.
const SEVERITY_COLOR = {
  Critical: '#d32f2f',
  Major: '#f57c00',
  Minor: '#fbc02d',
  Initial: '#1976d2',
}
const NORMAL_COLOR = '#388e3c'
// Maintenance / Suppressed are intentional non-issues and don't badge.
const BADGE_SEVERITIES = new Set(['Critical', 'Major', 'Minor', 'Initial'])

const iconCache = new Map()

function getIcon(color, severity, badgeColor, badgeSeverity, ncmNonCompliant, ispOutage) {
  const key = `${color}|${severity}|${badgeColor || ''}|${badgeSeverity || ''}|${ncmNonCompliant ? 'ncm' : ''}|${ispOutage ? 'isp' : ''}`
  if (!iconCache.has(key)) {
    const badge = badgeColor
      ? `<div class="device-marker-badge" style="background:${badgeColor}" ` +
        `data-severity="${badgeSeverity}"></div>`
      : ''
    // Bottom-left square: the site's ISP has an outage (IODA). Kept apart from the alarm badge (top-right dot).
    const isp = ispOutage ? '<div class="device-marker-isp" data-isp-outage="true"></div>' : ''
    iconCache.set(
      key,
      L.divIcon({
        className: 'device-marker',
        html:
          `<div class="device-marker-dot${ncmNonCompliant ? ' ncm-noncompliant' : ''}" ` +
          `style="background:${color}" data-severity="${severity}">${badge}${isp}</div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
        popupAnchor: [0, -9],
      }),
    )
  }
  return iconCache.get(key)
}

export default function DeviceMarker({ device, weatherApiKey, showIsp = true }) {
  const icon = useMemo(() => {
    const deviceTop = topDeviceSeverity(device.alarms)
    const color = SEVERITY_COLOR[deviceTop] || NORMAL_COLOR
    const componentTop = topComponentSeverity(device.alarms)
    const showBadge = BADGE_SEVERITIES.has(componentTop)
    return getIcon(
      color,
      deviceTop || 'Normal',
      showBadge ? SEVERITY_COLOR[componentTop] : null,
      showBadge ? componentTop : null,
      // A red ring marks an NCM non-compliant configuration, independent of
      // the alarm colour: a device can be alarm-free and still non-compliant.
      device.ncm?.status === 'noncompliant',
      showIsp && device.isp?.status === 'outage',
    )
  }, [device.alarms, device.ncm?.status, device.isp?.status, showIsp])

  // The same array between renders: react-leaflet calls setLatLng whenever the
  // position prop is a new object, and markercluster answers a "move" by removing
  // and re-adding the marker, which folds a spidered-out cluster back up and
  // closes its open popup. Every 60-second refresh re-renders the markers.
  const position = useMemo(() => [device.latitude, device.longitude], [device.latitude, device.longitude])

  return (
    <Marker position={position} icon={icon}>
      {/* Hover: who this is, without opening the popup. "Configuration non-compliant" used to be the dot's
          own title attribute; it moved here so the browser doesn't show a second tooltip on top. */}
      <Tooltip direction="top" offset={[0, -10]} className="device-tooltip">
        {deviceTooltipLines(device).map((line, i) => (
          <div key={i} className={i === 0 ? 'device-tooltip-name' : undefined}>{line}</div>
        ))}
      </Tooltip>
      <TabbedPopup device={device} apiKey={weatherApiKey} />
    </Marker>
  )
}
