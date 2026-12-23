import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, LayersControl, LayerGroup, useMap } from 'react-leaflet'
import MarkerClusterGroup from 'react-leaflet-cluster'
import L from 'leaflet'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import { useUrlParams } from './hooks/useUrlParams.js'
import { fetchDevices, fetchGatewayDevices } from './api/odata.js'
import { fetchSpectrumAlarmsForDevices } from './api/spectrum.js'
import { fetchActiveOutages, correlateOutagesToDevices, bannerOutageCount } from './api/odin.js'
import { fetchTunnels, getTunnelMetricsStatus } from './api/tunnels.js'
import { fetchAppNetaPaths, fetchAppNetaMpDevices } from './api/appneta.js'
import { fetchNetworkPathDetails } from './api/networkpath.js'
import { fetchRadarFrames } from './api/rainviewer.js'
import { fetchNcmCompliance, ncmConfig } from './api/ncm.js'
import { ncmInfoForDevice, nonCompliantDevices } from './lib/ncm-compliance.js'
import { getConfig } from './lib/config.js'
import {
  MAX_GATEWAY_REFS,
  parseGatewayRefs,
  gatewaysToShow,
  gatewayStatuses,
  describeGatewayStatus,
  isGatewayProblem,
  withoutGateways,
  selectTunnels,
  gatewayLegendRows,
} from './lib/gateways.js'
import { refreshIntervalMs } from './lib/refresh.js'
import { makeTimeWindow } from './lib/timeWindow.js'
import { keepPreviousDevices, refreshStatus } from './lib/refreshHealth.js'
import { OWM_TILE_OPTIONS, owmApiKeyFrom } from './lib/weatherTiles.js'
import {
  ENV_LAYER_LABELS,
  clearStoredLayers,
  loadStoredLayers,
  resolveInitialLayers,
  saveStoredLayers,
} from './lib/layerPrefs.js'
import DeviceMarker from './components/DeviceMarker.jsx'
import RainviewerLayer from './components/RainviewerLayer.jsx'
import Legend from './components/Legend.jsx'
import PowerOutageLayer from './components/PowerOutageLayer.jsx'
import TunnelLayer from './components/TunnelLayer.jsx'
import TunnelLegend from './components/TunnelLegend.jsx'
import AppNetaLayer from './components/AppNetaLayer.jsx'
import AppNetaLegend from './components/AppNetaLegend.jsx'
import DeviceSearch from './components/DeviceSearch.jsx'
import { PopupViewKeeper, ShowAllControl, fitToDevices } from './components/MapViewControls.jsx'
import { PopupViewMemory } from './lib/popupView.js'

// Cluster bubble takes the color of the highest-severity device inside it.
// data-severity is embedded in each marker's icon HTML by DeviceMarker.
const CLUSTER_COLOR = {
  Critical: '#d32f2f',
  Major: '#f57c00',
  Minor: '#fbc02d',
  Initial: '#1976d2',
  Normal: '#388e3c',
}
const CLUSTER_RANK = { Critical: 4, Major: 3, Minor: 2, Initial: 1, Normal: 0 }

function createClusterIcon(cluster) {
  const markers = cluster.getAllChildMarkers()
  let topRank = -1
  let topSev = 'Normal'
  for (const m of markers) {
    const html = m.options.icon?.options?.html || ''
    const match = html.match(/data-severity="([^"]+)"/)
    const sev = match ? match[1] : 'Normal'
    const rank = CLUSTER_RANK[sev] ?? 0
    if (rank > topRank) {
      topRank = rank
      topSev = sev
    }
  }
  const color = CLUSTER_COLOR[topSev] || CLUSTER_COLOR.Normal
  return L.divIcon({
    html: `<div class="device-cluster-bubble" style="background:${color}">${markers.length}</div>`,
    className: 'device-cluster',
    iconSize: [32, 32],
  })
}

const { Overlay } = LayersControl

const NO_DEVICES = []

// Merge the most-severe containing outage onto each device, so the popup's
// Site Info tab can warn "possible power outage in this area".
function withOutages(list, outages) {
  if (outages.length === 0) return list
  const map = correlateOutagesToDevices(list, outages)
  return list.map((d) => ({ ...d, outage: map.get(d.id) || null }))
}

// Attach NCM compliance to each device for the marker ring and the popup's
// Compliance tab. Absent entirely (no `ncm` field) when NCM isn't configured.
function withNcm(list, ncm) {
  if (!ncm || !ncm.enabled) return list
  if (ncm.error) {
    return list.map((d) => ({ ...d, ncm: { status: 'unavailable', error: ncm.error } }))
  }
  const { uiBaseUrl } = ncmConfig()
  return list.map((d) => ({
    ...d,
    ncm: ncmInfoForDevice(ncm.index, ncm.latestEvents, d, uiBaseUrl),
  }))
}

/**
 * Returns a LayersControl.sortFunction that sorts overlays by a known
 * name-prefix order, ignoring trailing dynamic suffixes like "(125)".
 * Used to keep panel order stable when overlay names carry live counts
 * — counts changing every 60s would otherwise cause react-leaflet to
 * re-add the layer at the end of Leaflet's list, scrambling the order.
 */
/**
 * Keep "(count)" suffixes on LayersControl overlay labels current.
 *
 * react-leaflet passes an Overlay's `name` to Leaflet once, when the layer
 * first registers, and ignores later changes — so a label rendered before
 * its data arrived stays at "Devices" / "(0)" forever. This re-registers the
 * layer with the control under the new label (public removeLayer +
 * addOverlay). The layer stays on the map, so checkbox state is preserved
 * and no overlayadd/overlayremove events fire.
 *
 * `labels` maps a stable label prefix to the full label. Finding the
 * registered layer reads the control's `_layers` list; if a future Leaflet
 * renames it, labels simply stop updating rather than breaking the map.
 */
function useOverlayLabels(controlRef, labels) {
  useEffect(() => {
    const control = controlRef.current
    if (!control || !Array.isArray(control._layers)) return
    for (const [prefix, label] of Object.entries(labels)) {
      const entry = control._layers.find(
        (e) => e.overlay && typeof e.name === 'string' && e.name.startsWith(prefix),
      )
      if (entry && entry.name !== label) {
        control.removeLayer(entry.layer)
        control.addOverlay(entry.layer, label)
      }
    }
  })
}

function makeSortByPrefix(order) {
  return (layerA, layerB, nameA, nameB) => {
    const a = order.findIndex((p) => nameA.startsWith(p))
    const b = order.findIndex((p) => nameB.startsWith(p))
    // Unknown names land at the bottom (preserved relative order)
    return (a === -1 ? Infinity : a) - (b === -1 ? Infinity : b)
  }
}

export default function App() {
  const params = useUrlParams()
  const config = getConfig()
  // Which layers start on: built-in defaults < runtime-config.json
  // `defaultLayers` < this browser's saved choices (see lib/layerPrefs.js).
  // Read once; later changes are saved by LayerPrefsSaver below.
  const [initialLayers] = useState(() => resolveInitialLayers(config.defaultLayers, loadStoredLayers()))
  // '' when no key is configured: the four OpenWeatherMap layers are then
  // left out of the Env menu and the popup's Weather tab explains why.
  const owmApiKey = owmApiKeyFrom(config)
  const { center: defaultCenter, zoom: defaultZoom } = config.mapDefaults
  const [devices, setDevices] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [outages, setOutages] = useState([])
  const [tunnels, setTunnels] = useState([])
  const [tunnelMetricsUnavailable, setTunnelMetricsUnavailable] = useState(false)
  const [missingTunnelMetric, setMissingTunnelMetric] = useState(null)
  const [appnetaPaths, setAppnetaPaths] = useState([])
  const [appnetaMps, setAppnetaMps] = useState([])
  // AppNeta targets / MPs by name, from the devices query: the target popup links to their PC pages.
  const [appnetaRecords, setAppnetaRecords] = useState(() => new Map())
  const [radarFrames, setRadarFrames] = useState({ host: '', frames: [] })
  // Weather tiles wait until the map has zoomed to the devices (see
  // FitBoundsToDevices) — loading them for the starting whole-US view first
  // roughly doubles the tile requests on every load.
  const [mapSettled, setMapSettled] = useState(false)
  const onMapSettled = useCallback(() => setMapSettled(true), [])
  // null until the first NCM load completes; then a fetchNcmCompliance() result.
  const [ncm, setNcm] = useState(null)

  // Devices and their alarms refresh inside the app, like tunnels and AppNeta
  // paths, so a NOC screen stays current without Portal auto-refresh:
  //   - devices every devices.refreshIntervalMs (default 5 min): new, removed
  //     or moved devices, plus fresh CPU / memory / availability. A "last
  //     hour"-style window from the URL moves forward to now on each refresh
  //     (see lib/timeWindow.js); a fixed historical window stays as it is;
  //   - alarms every alarms.refreshIntervalMs (default 1 min). The Spectrum
  //     handles behind the alarm query are cached for one device interval
  //     (see spectrum.js), so each alarm refresh is a single request.
  // Only the first load shows "Loading devices…" or a load error; a failed
  // refresh keeps the last good data on screen, logs a warning, and is
  // recorded in `health` so the status banner can say the data is stale
  // (with Portal auto-refresh off, nothing else would show it).
  const deviceRefreshMs = refreshIntervalMs(config.devices?.refreshIntervalMs, 300000)
  const alarmRefreshMs = refreshIntervalMs(config.alarms?.refreshIntervalMs, 60000)
  const [alarmsByName, setAlarmsByName] = useState(() => new Map())
  const [timeWindow] = useState(() => makeTimeWindow(params.startTime, params.endTime))
  // When each background refresh last worked, and whether its last attempt failed (see lib/refreshHealth.js).
  const [health, setHealth] = useState({
    devices: { lastOkAt: null, lastFailed: false },
    alarms: { lastOkAt: null, lastFailed: false },
  })
  const markRefresh = useCallback((source, ok) => {
    setHealth((h) => ({
      ...h,
      [source]: ok ? { lastOkAt: Date.now(), lastFailed: false } : { ...h[source], lastFailed: true },
    }))
  }, [])
  // How many devices the map is showing, for keepPreviousDevices.
  const shownDeviceCount = useRef(0)
  const fetchAlarms = useCallback(
    (names) => fetchSpectrumAlarmsForDevices(names, { topologyMaxAgeMs: deviceRefreshMs }),
    [deviceRefreshMs],
  )

  useEffect(() => {
    let cancelled = false
    let firstLoad = true
    // A slow Performance Center or Spectrum must not get a second load
    // stacked on top of one that's still running.
    let inFlight = false
    setLoading(true)
    setError(null)

    const load = () => {
      if (inFlight) return
      inFlight = true
      fetchDevices({ ...params, ...timeWindow() })
        .then(async ({ devices: data, appnetaRecords: records }) => {
          if (cancelled) return
          // A refresh that comes back empty after a good load is treated as a
          // failure: a query answered with a sign-in page instead of data
          // parses as zero devices, and would otherwise empty the map.
          if (keepPreviousDevices(shownDeviceCount.current, data, firstLoad)) {
            console.warn('Device refresh returned no devices; keeping the last ones')
            markRefresh('devices', false)
            return
          }
          // Alarms are fetched before the devices are shown, so markers never
          // flash green while their alarms are still on the way.
          const names = data.map((d) => d.name).filter(Boolean)
          let alarms = null
          try {
            alarms = await fetchAlarms(names)
          } catch (e) {
            // Non-fatal: devices still render; a refresh keeps the last alarms.
            console.warn('Alarm fetch failed:', e.message)
          }
          if (cancelled) return
          setAppnetaRecords(records)
          setDevices(data)
          shownDeviceCount.current = data.length
          markRefresh('devices', true)
          if (alarms) setAlarmsByName(alarms)
          markRefresh('alarms', Boolean(alarms))
          setError(null)
        })
        .catch((e) => {
          if (cancelled) return
          if (firstLoad) setError(e.message)
          else {
            console.warn('Device refresh failed:', e.message)
            markRefresh('devices', false)
          }
        })
        .finally(() => {
          inFlight = false
          if (cancelled || !firstLoad) return
          firstLoad = false
          setLoading(false)
        })
    }

    load()
    const timer = deviceRefreshMs ? setInterval(load, deviceRefreshMs) : null
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
    }
  }, [params, timeWindow, deviceRefreshMs, fetchAlarms, markRefresh])

  // A stable copy of `devices` that only changes when a device is added,
  // removed, renamed or moved — not on every refresh. The tunnel and AppNeta
  // queries depend on this, so a routine device refresh doesn't restart them.
  const deviceIdentityKey = devices
    .map((d) => `${d.id}|${d.name}|${d.latitude}|${d.longitude}`)
    .join('\n')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableDevices = useMemo(() => devices, [deviceIdentityKey])

  // Alarm-only refresh between device refreshes. The device load above
  // already fetched alarms, so this waits one interval before its first run.
  useEffect(() => {
    if (!alarmRefreshMs || stableDevices.length === 0) return
    let cancelled = false
    const names = stableDevices.map((d) => d.name).filter(Boolean)
    let inFlight = false // skip a tick while Spectrum is still answering the last one
    const timer = setInterval(() => {
      if (inFlight) return
      inFlight = true
      fetchAlarms(names)
        .then((alarms) => {
          if (cancelled) return
          setAlarmsByName(alarms)
          markRefresh('alarms', true)
        })
        .catch((e) => {
          console.warn('Alarm refresh failed:', e.message)
          if (!cancelled) markRefresh('alarms', false)
        })
        .finally(() => { inFlight = false })
    }, alarmRefreshMs)
    return () => { cancelled = true; clearInterval(timer) }
  }, [stableDevices, alarmRefreshMs, fetchAlarms, markRefresh])

  // The banner's refresh state, re-checked every 30 s: data going stale is a
  // matter of time passing, not of an event.
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])
  const refreshState = refreshStatus(
    [
      { name: 'Devices', intervalMs: deviceRefreshMs, ...health.devices },
      { name: 'Alarms', intervalMs: alarmRefreshMs, ...health.alarms },
    ],
    Math.max(clock, health.devices.lastOkAt ?? 0, health.alarms.lastOkAt ?? 0),
  )

  const devicesWithAlarms = useMemo(
    () => devices.map((d) => ({ ...d, alarms: alarmsByName.get(d.name) || [] })),
    [devices, alarmsByName],
  )

  // Gateways — devices outside the group that its devices tunnel to (an SD-WAN
  // hub, say), listed in runtime-config.json `gateways.devices`. They are drawn
  // on this map only and never added to the group, so the group's other
  // dashboards don't see them. With nothing listed: no request, no new menu
  // entries, and the tunnel query is exactly as before.
  const gatewayRefs = useMemo(() => parseGatewayRefs(config.gateways?.devices), [config])
  const gatewaysConfigured = gatewayRefs.ids.length + gatewayRefs.names.length > 0
  const [gatewayDevices, setGatewayDevices] = useState(NO_DEVICES)
  const [gatewayError, setGatewayError] = useState(null)
  // The tunnel fetch waits for this, so a gateway's tunnels aren't dropped by
  // a first fetch that ran before the gateways were known.
  const [gatewaysReady, setGatewaysReady] = useState(!gatewaysConfigured)
  const [gatewaysLayerOn, setGatewaysLayerOn] = useState(true)
  const [allGatewaysOn, setAllGatewaysOn] = useState(false)
  // Gateways the operator unticked in the Sites legend's Gateways section (empty = all selected).
  const [deselectedGatewayIds, setDeselectedGatewayIds] = useState(() => new Set())
  useEffect(() => {
    if (allGatewaysOn) setGatewaysLayerOn(true)
  }, [allGatewaysOn])
  useEffect(() => {
    if (!gatewaysLayerOn) setAllGatewaysOn(false)
  }, [gatewaysLayerOn])

  useEffect(() => {
    if (!gatewaysConfigured) return
    let cancelled = false
    setGatewaysReady(false)
    fetchGatewayDevices({ refs: gatewayRefs, startTime: params.startTime, endTime: params.endTime, debug: params.debug })
      .then(async (data) => {
        if (cancelled) return
        let alarmsByName = new Map()
        try {
          alarmsByName = await fetchSpectrumAlarmsForDevices(data.map((d) => d.name).filter(Boolean))
        } catch (e) {
          console.warn('Gateway alarm fetch failed:', e.message)
        }
        if (cancelled) return
        setGatewayDevices(data.map((d) => ({ ...d, alarms: alarmsByName.get(d.name) || [] })))
        setGatewayError(null)
      })
      .catch((e) => {
        if (cancelled) return
        console.warn('Gateway fetch failed:', e.message)
        setGatewayDevices(NO_DEVICES)
        setGatewayError(e.message)
      })
      .finally(() => {
        if (!cancelled) setGatewaysReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [params, gatewayRefs, gatewaysConfigured])

  const groupDeviceIds = useMemo(() => new Set(devices.map((d) => d.id)), [devices])
  // Gateways that can end a tunnel on this map: drawable, and not already in
  // the group. Passed to the tunnel fetch as a stable string key.
  // Every listed gateway that can be drawn, members of the group included: the gateway layer draws these,
  // the group's markers leave them out, and the selector in the Sites legend lists them.
  const listedGatewayIds = useMemo(
    () => new Set(gatewaysToShow({ gateways: gatewayDevices, groupDeviceIds, showAll: true }).map((g) => g.id)),
    [gatewayDevices, groupDeviceIds],
  )
  const gatewayEndpointKey = useMemo(
    () => gatewaysToShow({ gateways: gatewayDevices, groupDeviceIds, showAll: true }).map((g) => g.id).join(','),
    [gatewayDevices, groupDeviceIds],
  )

  // Power outages — independent of devices/alarms. Non-fatal on failure:
  // the layer toggle just shows nothing rather than blocking the map.
  // Refreshes on an interval since the ODIN feed updates every ~10 min.
  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetchActiveOutages()
        .then((data) => { if (!cancelled) setOutages(data) })
        .catch((e) => console.warn('Power outage fetch failed:', e.message))
    }
    load()
    const ms = refreshIntervalMs(config.powerOutages.refreshIntervalMs, 600000)
    const timer = ms ? setInterval(load, ms) : null
    return () => { cancelled = true; if (timer) clearInterval(timer) }
  }, [config.powerOutages.refreshIntervalMs])

  // NCM configuration compliance — optional and independent of devices.
  // When NCM isn't configured on this Portal the proxy answers 404 and the
  // feature stays invisible. Compliance changes on audit cadence, so this
  // refreshes slowly (default 15 min). Debug mode uses sample devices and
  // calls no backend, so NCM stays off there too.
  useEffect(() => {
    if (params.debug) { setNcm({ enabled: false }); return }
    let cancelled = false
    const load = () => {
      fetchNcmCompliance()
        .then((result) => { if (!cancelled) setNcm(result) })
        .catch((e) => { if (!cancelled) setNcm({ enabled: true, error: e.message }) })
    }
    load()
    const timer = setInterval(load, ncmConfig().refreshIntervalMs)
    return () => { cancelled = true; clearInterval(timer) }
  }, [params.debug])

  // RainViewer radar frames — independent of devices/alarms. Non-fatal on
  // failure: the overlay just shows nothing rather than blocking the map.
  // Refreshes on an interval since RainViewer's frames update every ~10 min.
  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetchRadarFrames()
        .then((data) => { if (!cancelled) setRadarFrames(data) })
        .catch((e) => console.warn('RainViewer fetch failed:', e.message))
    }
    load()
    const ms = refreshIntervalMs(config.rainviewer.refreshIntervalMs, 600000)
    const timer = ms ? setInterval(load, ms) : null
    return () => { cancelled = true; if (timer) clearInterval(timer) }
  }, [config.rainviewer.refreshIntervalMs])

  // Collapse PC duplicate device records (same Name + PrimaryIPAddress,
  // different GlobalIDs — happens when a re-discovered device's stale entry
  // wasn't decommissioned). Heuristic, in priority order:
  //   1. Prefer the duplicate whose ID appears in a tunnel — that's the
  //      one PC's tunnel polling is actually using for the physical device.
  //   2. If neither is in tunnels yet (initial load, before tunnels arrive),
  //      prefer the one with non-null cpu/memory metrics.
  //   3. Otherwise keep the first encountered.
  // The right long-term fix is for the PC admin to delete the stale record.
  // Where to put the map back when a popup that moved it closes (src/lib/popupView.js).
  const popupViewMemory = useMemo(() => new PopupViewMemory(), [])
  const dedupedDevices = useMemo(() => {
    if (devicesWithAlarms.length === 0) return devicesWithAlarms
    const tunnelIds = new Set()
    for (const t of tunnels) {
      if (t.sourceId != null) tunnelIds.add(t.sourceId)
      if (t.destId != null) tunnelIds.add(t.destId)
    }
    const byKey = new Map()
    for (const d of devicesWithAlarms) {
      if (!d.name || !d.ip) {
        byKey.set(`__nokey:${d.id}`, d)
        continue
      }
      const key = `${d.name}|${d.ip}`
      const prev = byKey.get(key)
      if (!prev) {
        byKey.set(key, d)
        continue
      }
      const prevInTunnels = tunnelIds.has(prev.id)
      const candInTunnels = tunnelIds.has(d.id)
      if (candInTunnels !== prevInTunnels) {
        if (candInTunnels) byKey.set(key, d)
        continue
      }
      const prevHasMetrics = prev.cpu != null || prev.memory != null
      const candHasMetrics = d.cpu != null || d.memory != null
      if (candHasMetrics && !prevHasMetrics) byKey.set(key, d)
    }
    return [...byKey.values()]
  }, [devicesWithAlarms, tunnels])

  // No devices to zoom to (empty group, or the device query failed): there's
  // no fit to wait for, so the weather can load for the starting view.
  const weatherReady = mapSettled || (!loading && dedupedDevices.length === 0)

  const devicesWithOutages = useMemo(() => withOutages(dedupedDevices, outages), [dedupedDevices, outages])
  const devicesWithNcm = useMemo(() => withNcm(devicesWithOutages, ncm), [devicesWithOutages, ncm])

  // SD-WAN tunnels — fetched after devices land so we can constrain the
  // query to tunnels whose endpoints are both on the map. Refreshes on an
  // interval (lookbackSeconds is short, so we need to re-poll to keep the
  // sample window current and catch metric spikes as they happen).
  useEffect(() => {
    if (stableDevices.length === 0 || !gatewaysReady) return
    let cancelled = false
    const ids = stableDevices.map((d) => d.id).filter(Boolean)
    const extraEndpointIds = gatewayEndpointKey ? gatewayEndpointKey.split(',').map(Number) : []
    const load = () => {
      fetchTunnels(ids, { debug: params.debug, extraEndpointIds })
        .then((data) => {
          if (cancelled) return
          setTunnels(data)
          const status = getTunnelMetricsStatus()
          setTunnelMetricsUnavailable(status.unavailable)
          setMissingTunnelMetric(status.missingProperty)
        })
        .catch((e) => console.warn('Tunnel fetch failed:', e.message))
    }
    load()
    const ms = refreshIntervalMs(config.tunnels.refreshIntervalMs, 60000)
    const timer = ms ? setInterval(load, ms) : null
    return () => { cancelled = true; if (timer) clearInterval(timer) }
  }, [stableDevices, params.debug, config.tunnels.refreshIntervalMs, gatewaysReady, gatewayEndpointKey])

  // AppNeta MP devices — fetched once on app load, regardless of overlay
  // state. Cheap (~25 records) and the data is stable; no need to gate on
  // overlay since the user may toggle the layer on at any time and we want
  // it responsive. Non-fatal: if the customer's PC has no AppNeta-tagged
  // devices the response is just empty and the layer renders nothing.
  useEffect(() => {
    if (!config.showAppNetaPaths) return
    let cancelled = false
    fetchAppNetaMpDevices(params)
      .then((data) => { if (!cancelled) setAppnetaMps(data) })
      .catch((e) => console.warn('AppNeta MP fetch failed:', e.message))
    return () => { cancelled = true }
  }, [config.showAppNetaPaths, params])

  // AppNeta paths + 5-min metric window. Fetched after both PC devices
  // and AppNeta MPs land, since the path filter needs the union of both
  // pools to join `sourceAppliance` to a PC device id. Refreshes on the
  // configured interval (default 60s) so metric spikes show up promptly.
  useEffect(() => {
    if (!config.showAppNetaPaths) return
    if (stableDevices.length === 0 && appnetaMps.length === 0) return
    let cancelled = false
    const byName = new Map()
    for (const d of stableDevices) if (d.name) byName.set(d.name, d)
    for (const m of appnetaMps) if (m.name) byName.set(m.name, m)
    const load = () => {
      fetchAppNetaPaths(byName, { debug: params.debug })
        .then(async (data) => {
          if (cancelled) return
          // Enrich each path with PC metadata (LocalID for the popup
          // redirector link, plus PC's Description and CreateTime for
          // display). PC OData doesn't expose path inventory, so we
          // get this from the Data Aggregator. Best-effort: if DA is
          // unreachable, paths still render without the deep-link or
          // extra metadata.
          try {
            const details = await fetchNetworkPathDetails(data, {
              debug: params.debug,
            })
            if (cancelled) return
            setAppnetaPaths(
              data.map((p) => {
                const d = details.get(Number(p.id))
                return {
                  ...p,
                  localId: d?.localId ?? null,
                  pcDescription: d?.description ?? null,
                  pcCreatedAt: d?.createTime ?? null,
                }
              }),
            )
          } catch (e) {
            console.warn('DA networkpath mapping failed:', e.message)
            if (!cancelled) setAppnetaPaths(data)
          }
        })
        .catch((e) => console.warn('AppNeta path fetch failed:', e.message))
    }
    load()
    const ms = refreshIntervalMs(config.appnetaPaths.refreshIntervalMs, 60000)
    const timer = ms ? setInterval(load, ms) : null
    return () => { cancelled = true; if (timer) clearInterval(timer) }
  }, [
    stableDevices,
    appnetaMps,
    params.debug,
    config.showAppNetaPaths,
    config.appnetaPaths.refreshIntervalMs,
  ])

  // The gateways to draw now: automatic (a tunnel from the group ends at it) or
  // every configured one under "Show all gateways". Decorated like the group's
  // devices so their popups match.
  const shownGateways = useMemo(
    () => withNcm(
      withOutages(
        gatewaysToShow({ gateways: gatewayDevices, tunnels, groupDeviceIds, showAll: allGatewaysOn, deselected: deselectedGatewayIds }),
        outages,
      ),
      ncm,
    ),
    [gatewayDevices, tunnels, groupDeviceIds, allGatewaysOn, deselectedGatewayIds, outages, ncm],
  )
  // Only drawn gateways can anchor a tunnel line: TunnelLayer skips a tunnel
  // whose endpoint isn't here, so unchecking Gateways hides their tunnels too.
  const drawnGateways = useMemo(
    () => (gatewaysLayerOn ? shownGateways : NO_DEVICES),
    [gatewaysLayerOn, shownGateways],
  )

  const devicesById = useMemo(
    () => new Map([...withoutGateways(dedupedDevices, listedGatewayIds), ...drawnGateways].map((d) => [d.id, d])),
    [dedupedDevices, listedGatewayIds, drawnGateways],
  )

  // Per-device visibility toggle for tunnel rendering. Tracked as the
  // negative set ("hidden") so an empty set means "all checked" — no need
  // to repopulate when devices first load. Tunnel renders only when BOTH
  // endpoints are checked, letting the user isolate a specific A↔B view.
  const [hiddenDeviceIds, setHiddenDeviceIds] = useState(() => new Set())
  const toggleDeviceVisibility = useCallback((id) => {
    setHiddenDeviceIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  // Site rows hide a site's tunnels; the Gateways section picks which gateways' tunnels show (selectTunnels).
  const visibleTunnels = useMemo(
    () => selectTunnels({
      tunnels,
      gatewayIds: listedGatewayIds,
      deselected: deselectedGatewayIds,
      hiddenSiteIds: hiddenDeviceIds,
      showGatewayMesh: allGatewaysOn,
    }),
    [tunnels, listedGatewayIds, deselectedGatewayIds, hiddenDeviceIds, allGatewaysOn],
  )
  const toggleGateway = useCallback((id) => {
    setDeselectedGatewayIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const onlyGateway = useCallback((id) => {
    setDeselectedGatewayIds(new Set([...listedGatewayIds].filter((g) => g !== id)))
  }, [listedGatewayIds])
  const setAllGatewaysSelected = useCallback((selected) => {
    setDeselectedGatewayIds(selected ? new Set() : new Set(listedGatewayIds))
  }, [listedGatewayIds])
  // Devices that appear as either endpoint in any tunnel — the universe
  // covered by the tunnel legend's per-site rows. Used by the legend's
  // header "select all" checkbox.
  const tunnelDeviceIds = useMemo(
    () => new Set(
      tunnels.flatMap((t) => [t.sourceId, t.destId]).filter((id) => id != null && !listedGatewayIds.has(id)),
    ),
    [tunnels, listedGatewayIds],
  )
  const setAllTunnelDevicesVisible = useCallback((visible) => {
    setHiddenDeviceIds(visible ? new Set() : new Set(tunnelDeviceIds))
  }, [tunnelDeviceIds])

  // Mirrors the SD-WAN Tunnels overlay's on/off state. The legend mounts
  // when this is true and unmounts when false — so unchecking the overlay
  // hides the legend, and re-checking it brings the legend back fresh
  // (its internal `hidden` resets), even if the user had × -closed it.
  // Starts off — only the Devices layer is on by default; users opt in
  // to the SD-WAN tunnels view (and AppNeta layer below) explicitly.
  const [tunnelLayerOn, setTunnelLayerOn] = useState(initialLayers.tunnels)

  // Devices ↔ SD-WAN Tunnels are coupled both ways to enforce the
  // invariant "Tunnels can only be on when Devices is on" (SDWan tunnel
  // lines without endpoint markers are confusing):
  //   - tunnelLayerOn becomes true → auto-check Devices
  //   - devicesLayerOn becomes false → auto-uncheck Tunnels
  // Both overlays are controlled (`checked={state}` rather than just
  // initial `checked`) so the props re-flow into the layer control UI.
  const [devicesLayerOn, setDevicesLayerOn] = useState(initialLayers.devices)
  useEffect(() => {
    if (tunnelLayerOn) setDevicesLayerOn(true)
  }, [tunnelLayerOn])
  useEffect(() => {
    if (!devicesLayerOn) setTunnelLayerOn(false)
  }, [devicesLayerOn])

  // "Non-Compliant Devices" filter in the Network menu. It narrows the
  // Devices layer rather than drawing its own markers, so it's coupled to
  // Devices the same way Tunnels is: turning the filter on turns Devices on,
  // and turning Devices off clears the filter.
  const [ncmFilterOn, setNcmFilterOn] = useState(initialLayers.ncmFilter)
  useEffect(() => {
    if (ncmFilterOn) setDevicesLayerOn(true)
  }, [ncmFilterOn])
  useEffect(() => {
    if (!devicesLayerOn) setNcmFilterOn(false)
  }, [devicesLayerOn])
  // Only offered when NCM is configured and answering — and only applied
  // then, so an NCM outage can't leave the map silently filtered.
  const ncmAvailable = Boolean(ncm && ncm.enabled && !ncm.error)

  const envControlRef = useRef(null)
  const networkControlRef = useRef(null)

  // Markers by markerKey, filled in by DeviceMarker, so the search box can
  // zoom to one; clusterRef lets it open the cluster a device sits in.
  const markerRegistry = useRef(new Map())
  const registerMarker = useCallback((key, marker) => {
    if (marker) markerRegistry.current.set(key, marker)
    else markerRegistry.current.delete(key)
  }, [])
  const clusterRef = useRef(null)

  // Per-MP visibility for the AppNeta path layer. Same negative-set pattern
  // as `hiddenDeviceIds` above (empty = all checked, no need to repopulate
  // when MPs first load). A path renders only when its source MP is checked.
  const [hiddenAppnetaMpIds, setHiddenAppnetaMpIds] = useState(() => new Set())
  const toggleAppnetaMpVisibility = useCallback((id) => {
    setHiddenAppnetaMpIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const visibleAppnetaPaths = useMemo(
    () => appnetaPaths.filter((p) => !hiddenAppnetaMpIds.has(p.sourceDeviceId)),
    [appnetaPaths, hiddenAppnetaMpIds],
  )
  // MPs that are SOURCES of at least one path. These appear as legend
  // rows AND as bullseye markers in the AppNeta layer. Hiding from the
  // legend (per-row checkbox or select-all) only affects this set.
  const renderableAppnetaMps = useMemo(() => {
    const sourceIds = new Set(appnetaPaths.map((p) => p.sourceDeviceId))
    return appnetaMps.filter((m) => sourceIds.has(m.id))
  }, [appnetaMps, appnetaPaths])
  // Orphan MPs — picked up by the name-pattern fetcher but not actually
  // generating paths. Off by default (they fall through to the regular
  // device cluster). Customer can opt in via showOrphanAppnetaMps:true
  // to also render them as bullseyes; they get no legend row, so the
  // legend's select-all doesn't affect them — they stay visible until
  // the user toggles the flag back off or unchecks the AppNeta overlay.
  const orphanAppnetaMps = useMemo(() => {
    if (!config.showOrphanAppnetaMps) return []
    const sourceIds = new Set(appnetaPaths.map((p) => p.sourceDeviceId))
    return appnetaMps.filter((m) => !sourceIds.has(m.id))
  }, [appnetaMps, appnetaPaths, config.showOrphanAppnetaMps])
  // What the AppNeta layer renders: legend-controlled renderable MPs +
  // unconditional orphan MPs (when the flag is on).
  const visibleAppnetaMps = useMemo(
    () => [
      ...renderableAppnetaMps.filter((m) => !hiddenAppnetaMpIds.has(m.id)),
      ...orphanAppnetaMps,
    ],
    [renderableAppnetaMps, hiddenAppnetaMpIds, orphanAppnetaMps],
  )
  // Toggle-all callback for the legend's header checkbox. Orphans aren't
  // in renderableAppnetaMps, so they're untouched by select-all — exactly
  // what we want: a flag-enabled "always show" lane.
  const setAllAppnetaMpsVisible = useCallback((visible) => {
    setHiddenAppnetaMpIds(visible
      ? new Set()
      : new Set(renderableAppnetaMps.map((m) => m.id)))
  }, [renderableAppnetaMps])
  // Mirrors the AppNeta MPs overlay's on/off state — same pattern as
  // tunnelLayerOn. Starts off so customers without AppNeta see no change.
  // Can't start on when the AppNeta overlay isn't offered at all (showAppNetaPaths off).
  const [appnetaLayerOn, setAppnetaLayerOn] = useState(initialLayers.appneta && config.showAppNetaPaths)

  // When the AppNeta layer is on, exclude every MP it claims from the
  // device cluster so each MP gets exactly one marker (the AppNeta layer
  // takes over). Includes orphans when the flag is on — they then render
  // as AppNeta bullseyes instead of cluster bubbles. When the flag is
  // off, orphans aren't in this set, so they stay in the cluster (their
  // only representation).
  const appnetaMpIdSet = useMemo(
    () => new Set([
      ...renderableAppnetaMps.map((m) => m.id),
      ...orphanAppnetaMps.map((m) => m.id),
    ]),
    [renderableAppnetaMps, orphanAppnetaMps],
  )
  // Listed gateways that are members of the group are drawn by the gateway layer, not here.
  const clusterDevices = useMemo(
    () => withoutGateways(
      appnetaLayerOn ? devicesWithNcm.filter((d) => !appnetaMpIdSet.has(d.id)) : devicesWithNcm,
      listedGatewayIds,
    ),
    [devicesWithNcm, appnetaLayerOn, appnetaMpIdSet, listedGatewayIds],
  )
  const nonCompliantClusterDevices = useMemo(() => nonCompliantDevices(clusterDevices), [clusterDevices])
  const ncmFilterActive = ncmFilterOn && ncmAvailable
  const displayedDevices = ncmFilterActive ? nonCompliantClusterDevices : clusterDevices
  // The search box finds what is drawn: the device markers (when that layer is
  // on) and the gateways.
  const searchableDevices = useMemo(
    () => [...(devicesLayerOn ? displayedDevices : NO_DEVICES), ...drawnGateways],
    [devicesLayerOn, displayedDevices, drawnGateways],
  )

  // Overlay labels, defined once so the initial registration and later
  // updates (useOverlayLabels) always agree.
  const devicesLabel = `Devices${clusterDevices.length ? ` (${clusterDevices.length})` : ''}`
  const tunnelsLabel = `SD-WAN Tunnels${tunnels.length ? ` (${tunnels.length})` : ''}`
  const appnetaLabel = `AppNeta MPs${appnetaPaths.length ? ` (${appnetaPaths.length})` : ''}`
  const nonCompliantLabel = `Non-Compliant Devices (${nonCompliantClusterDevices.length})`
  const gatewaysLabel = `Gateways${shownGateways.length ? ` (${shownGateways.length})` : ''}`
  // Counts the distinct outages shown in the banners of the devices currently
  // on the map (so it follows the Non-Compliant filter); the layer itself
  // still draws every outage.
  const affectedOutageCount = useMemo(() => bannerOutageCount(displayedDevices), [displayedDevices])
  const outagesLabel = `Power Outages${affectedOutageCount ? ` (${affectedOutageCount})` : ''}`
  useOverlayLabels(networkControlRef, {
    'Devices': devicesLabel,
    'SD-WAN Tunnels': tunnelsLabel,
    'AppNeta MPs': appnetaLabel,
    'Non-Compliant Devices': nonCompliantLabel,
    'Gateways': gatewaysLabel,
  })

  // What the status banner says about gateways: how many are drawn, and on
  // hover, one line per configured gateway saying why it is or isn't shown —
  // so a site where one doesn't appear can tell why from a screenshot.
  // Tunnels that belong to the site: everything except those between two listed gateways (the backbone),
  // so the banner's per-gateway counts match the Gateways section of the Sites legend.
  const siteTunnels = useMemo(
    () => tunnels.filter((t) => !(listedGatewayIds.has(t.sourceId) && listedGatewayIds.has(t.destId))),
    [tunnels, listedGatewayIds],
  )
  const gatewayReport = useMemo(() => {
    if (!gatewaysConfigured || params.debug) return null
    const statuses = gatewayStatuses(gatewayRefs, gatewayDevices, siteTunnels, groupDeviceIds)
    const lines = gatewayError
      ? [`Gateways could not be loaded: ${gatewayError}`]
      : statuses.map((st) => describeGatewayStatus(st, { showAll: allGatewaysOn }))
    if (gatewayRefs.truncated) lines.push(`Only the first ${MAX_GATEWAY_REFS} configured gateways are used.`)
    return {
      shown: drawnGateways.length,
      lines,
      warn: Boolean(gatewayError) || gatewayRefs.truncated || statuses.some(isGatewayProblem),
    }
  }, [gatewaysConfigured, params.debug, gatewayRefs, gatewayDevices, siteTunnels, groupDeviceIds,
    gatewayError, allGatewaysOn, drawnGateways])
  useOverlayLabels(envControlRef, { 'Power Outages': outagesLabel })
  // A marker's new icon (setIcon) doesn't redraw the cluster bubble it sits in; markercluster redraws bubbles only
  // when it re-clusters, e.g. on zoom. So the bubbles are refreshed after the markers update, or a bubble would keep
  // the alarm colour from the last zoom (a new Critical alarm left it green). Runs after the DeviceMarker children
  // have applied their new icons (child effects run first).
  useEffect(() => {
    clusterRef.current?.refreshClusters()
  }, [displayedDevices])
  // The Gateways section of the Sites legend (null when no gateways are configured).
  const gatewayRows = useMemo(
    () => (gatewaysConfigured && !params.debug
      ? gatewayLegendRows({
        statuses: gatewayStatuses(gatewayRefs, gatewayDevices, siteTunnels, groupDeviceIds),
        gateways: gatewayDevices,
        tunnels,
        gatewayIds: listedGatewayIds,
        deselected: deselectedGatewayIds,
      })
      : null),
    [gatewaysConfigured, params.debug, gatewayRefs, gatewayDevices, siteTunnels, tunnels, groupDeviceIds, listedGatewayIds, deselectedGatewayIds],
  )

  return (
    <div className="app">
      <StatusBanner
        loading={loading}
        error={error}
        count={withoutGateways(dedupedDevices, listedGatewayIds).length}
        shown={ncmFilterActive ? displayedDevices.length : null}
        debug={params.debug}
        gateways={gatewayReport}
        beta={config.releaseChannel === 'beta'}
        refresh={refreshState}
      />
      {tunnelLayerOn && tunnelMetricsUnavailable && (
        <div className="status-banner status-empty tunnel-metrics-note">
          SD-WAN tunnel metrics unavailable — this Performance Center doesn't
          expose <code>{missingTunnelMetric}</code>. Tunnels render without
          jitter/latency/loss coloring.
        </div>
      )}
      <MapContainer
        center={defaultCenter}
        zoom={defaultZoom}
        minZoom={2}
        maxZoom={18}
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {/* Secondary control: environmental context (weather + outages).
            Declared first so it stacks ABOVE the network control at
            top-right. Toggled less often than network layers.
            sortFunction keeps the panel order stable when useOverlayLabels
            re-registers an overlay under its updated "(count)" label —
            react-leaflet itself never updates a label after registration. */}
        <LayersControl
          ref={envControlRef}
          position="topright"
          sortLayers
          sortFunction={makeSortByPrefix(['Precipitation', 'Temperature', 'Wind', 'Clouds', 'Weather Radar', 'Power Outages'])}
        >
          {/* OpenWeatherMap layers need a key (owmApiKey in runtime-config.json);
              without one they're left out of the menu rather than shown empty. */}
          {owmApiKey && (
            <Overlay checked={initialLayers.precipitation} name="Precipitation">
              <DeferredTiles ready={weatherReady}>
                <TileLayer
                  attribution='&copy; <a href="https://openweathermap.org">OpenWeatherMap</a>'
                  url={`https://tile.openweathermap.org/map/precipitation_new/{z}/{x}/{y}.png?appid=${owmApiKey}`}
                  {...OWM_TILE_OPTIONS}
                  opacity={0.6}
                />
              </DeferredTiles>
            </Overlay>
          )}
          {owmApiKey && (
            <Overlay checked={initialLayers.temperature} name="Temperature">
              <DeferredTiles ready={weatherReady}>
                <TileLayer
                  attribution='&copy; <a href="https://openweathermap.org">OpenWeatherMap</a>'
                  url={`https://tile.openweathermap.org/map/temp_new/{z}/{x}/{y}.png?appid=${owmApiKey}`}
                  {...OWM_TILE_OPTIONS}
                  opacity={0.6}
                />
              </DeferredTiles>
            </Overlay>
          )}
          {owmApiKey && (
            <Overlay checked={initialLayers.wind} name="Wind">
              <DeferredTiles ready={weatherReady}>
                <TileLayer
                  attribution='&copy; <a href="https://openweathermap.org">OpenWeatherMap</a>'
                  url={`https://tile.openweathermap.org/map/wind_new/{z}/{x}/{y}.png?appid=${owmApiKey}`}
                  {...OWM_TILE_OPTIONS}
                  opacity={0.6}
                />
              </DeferredTiles>
            </Overlay>
          )}
          {owmApiKey && (
            <Overlay checked={initialLayers.clouds} name="Clouds">
              <DeferredTiles ready={weatherReady}>
                <TileLayer
                  attribution='&copy; <a href="https://openweathermap.org">OpenWeatherMap</a>'
                  url={`https://tile.openweathermap.org/map/clouds_new/{z}/{x}/{y}.png?appid=${owmApiKey}`}
                  {...OWM_TILE_OPTIONS}
                  opacity={0.6}
                />
              </DeferredTiles>
            </Overlay>
          )}
          <Overlay checked={initialLayers.radar} name="Weather Radar">
            <DeferredTiles ready={weatherReady}>
              <RainviewerLayer host={radarFrames.host} frames={radarFrames.frames} />
            </DeferredTiles>
          </Overlay>
          <Overlay checked={initialLayers.outages} name={outagesLabel}>
            <PowerOutageLayer outages={outages} />
          </Overlay>
        </LayersControl>

        {/* Primary control: network layers (what the operator actively
            works with). Stacked below the climate control at top-right. */}
        <LayersControl
          ref={networkControlRef}
          position="topright"
          sortLayers
          sortFunction={makeSortByPrefix(['Devices', 'SD-WAN Tunnels', 'Gateways', 'Show all gateways', 'AppNeta MPs', 'Non-Compliant Devices'])}
        >
          <Overlay checked={devicesLayerOn} name={devicesLabel}>
            <MarkerClusterGroup
              ref={clusterRef}
              iconCreateFunction={createClusterIcon}
              showCoverageOnHover={false}
              zoomToBoundsOnClick={false}
              spiderfyOnMaxZoom={true}
              maxClusterRadius={config.clusterRadius}
              eventHandlers={{
                clusterclick: (e) => e.layer.spiderfy(),
              }}
            >
              {displayedDevices.map((d) => (
                <DeviceMarker key={d.id} device={d} weatherApiKey={owmApiKey} registerMarker={registerMarker} />
              ))}
            </MarkerClusterGroup>
          </Overlay>
          <Overlay checked={tunnelLayerOn} name={tunnelsLabel}>
            <TunnelLayer tunnels={visibleTunnels} devicesById={devicesById} />
          </Overlay>
          {gatewaysConfigured && (
            // Not clustered: a gateway is usually far from the group's sites,
            // and should stay visible on its own.
            <Overlay checked={gatewaysLayerOn} name={gatewaysLabel}>
              <LayerGroup>
                {shownGateways.map((g) => (
                  <DeviceMarker key={`gateway-${g.id}`} device={g} weatherApiKey={owmApiKey} registerMarker={registerMarker} />
                ))}
              </LayerGroup>
            </Overlay>
          )}
          {gatewaysConfigured && (
            // A switch, not a layer (see the Non-Compliant filter below).
            <Overlay checked={allGatewaysOn} name="Show all gateways">
              <LayerGroup />
            </Overlay>
          )}
          {config.showAppNetaPaths && (
            <Overlay checked={appnetaLayerOn} name={appnetaLabel}>
              <AppNetaLayer
                paths={visibleAppnetaPaths}
                appnetaMps={visibleAppnetaMps}
                targetRecords={appnetaRecords}
              />
            </Overlay>
          )}
          {ncmAvailable && (
            // A filter, not a layer: the empty LayerGroup only exists so the
            // checkbox registers — an Overlay with no Leaflet layer inside
            // never appears in the control (see TunnelLayer).
            <Overlay checked={ncmFilterOn} name={nonCompliantLabel}>
              <LayerGroup />
            </Overlay>
          )}
        </LayersControl>


        <FitBoundsToDevices devices={dedupedDevices} onSettled={onMapSettled} />
        <DeviceSearch devices={searchableDevices} markers={markerRegistry} clusterRef={clusterRef} />
        <PopupViewKeeper memory={popupViewMemory} />
        <ShowAllControl devices={dedupedDevices} memory={popupViewMemory} />

        <LayersControlLabeler />
        <LayerPrefsReset />
        <LayerPrefsSaver
          initial={initialLayers}
          network={{
            devices: devicesLayerOn,
            tunnels: tunnelLayerOn,
            appneta: appnetaLayerOn,
            ncmFilter: ncmFilterOn,
          }}
        />
        <DevicesOverlayWatcher onChange={setDevicesLayerOn} />
        <TunnelOverlayWatcher onChange={setTunnelLayerOn} />
        {config.showAppNetaPaths && <AppNetaOverlayWatcher onChange={setAppnetaLayerOn} />}
        {ncmAvailable && <NcmFilterOverlayWatcher onChange={setNcmFilterOn} />}
        {gatewaysConfigured && <OverlayWatcher prefix="Gateways" onChange={setGatewaysLayerOn} />}
        {gatewaysConfigured && <OverlayWatcher prefix="Show all gateways" onChange={setAllGatewaysOn} />}
        {config.showAlarmLegend && <Legend />}
        {config.showTunnelLegend && tunnelLayerOn && (
          <TunnelLegend
            tunnels={tunnels}
            devicesById={devicesById}
            hiddenDeviceIds={hiddenDeviceIds}
            onToggleDevice={toggleDeviceVisibility}
            onToggleAll={setAllTunnelDevicesVisible}
            gatewayIds={listedGatewayIds}
            gatewayRows={gatewayRows}
            onToggleGateway={toggleGateway}
            onOnlyGateway={onlyGateway}
            onAllGateways={setAllGatewaysSelected}
          />
        )}
        {config.showAppNetaLegend && appnetaLayerOn && (
          <AppNetaLegend
            paths={appnetaPaths}
            hiddenDeviceIds={hiddenAppnetaMpIds}
            onToggleDevice={toggleAppnetaMpVisibility}
            onToggleAll={setAllAppnetaMpsVisible}
          />
        )}
      </MapContainer>
    </div>
  )
}

/**
 * Watches Leaflet's overlayadd / overlayremove events and reports the
 * SD-WAN Tunnels overlay's on/off state up to App. Matches on the overlay
 * name prefix so the dynamic `(count)` suffix on the label doesn't break it.
 */
function TunnelOverlayWatcher({ onChange }) {
  const map = useMap()
  useEffect(() => {
    const matches = (e) =>
      typeof e?.name === 'string' && e.name.startsWith('SD-WAN Tunnels')
    const onAdd = (e) => { if (matches(e)) onChange(true) }
    const onRemove = (e) => { if (matches(e)) onChange(false) }
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, onChange])
  return null
}

/**
 * Tags the two stacked LayersControl widgets at top-right with class
 * names, hover-tooltip text, and badge text so users can tell the
 * stack-of-papers icons apart at a glance AND get a styled tooltip on
 * hover. Also disables Leaflet's default hover-to-expand: users must
 * CLICK the icon to open the panel. Runs once after mount.
 *
 * Order at top-right (top → bottom): Climate, Network. Determined by
 * the order the two LayersControl components appear in the JSX above.
 */
function LayersControlLabeler() {
  const map = useMap()
  useEffect(() => {
    const corner = map.getContainer().querySelector('.leaflet-top.leaflet-right')
    if (!corner) return
    const controls = corner.querySelectorAll('.leaflet-control-layers')
    const meta = [
      { cls: 'layers-control-env',     badge: 'Env',     tooltip: 'Environment' },
      { cls: 'layers-control-network', badge: 'Network', tooltip: 'Network' },
    ]
    controls.forEach((ctrl, i) => {
      if (meta[i]) configureLayersControl(ctrl, meta[i].cls, meta[i].badge, meta[i].tooltip)
    })
  }, [map])
  return null
}

function configureLayersControl(ctrl, cls, badge, tooltip) {
  if (!ctrl) return
  ctrl.classList.add(cls)
  const toggle = ctrl.querySelector('.leaflet-control-layers-toggle')
  if (!toggle) return

  // Strip Leaflet's hover- and focus-driven expanders so the panel only
  // opens on an explicit click. Hover stays free for the styled tooltip
  // (:hover::before in App.css) — otherwise mousing in immediately
  // expands the menu and the tooltip never gets a chance to render.
  L.DomEvent.off(ctrl, 'mouseenter mouseleave')
  L.DomEvent.off(toggle, 'click focus')
  L.DomEvent.on(toggle, 'click', (e) => {
    L.DomEvent.stop(e)
    if (ctrl.classList.contains('leaflet-control-layers-expanded')) {
      ctrl.classList.remove('leaflet-control-layers-expanded')
      ctrl.classList.add('leaflet-control-layers-collapsed')
    } else {
      ctrl.classList.remove('leaflet-control-layers-collapsed')
      ctrl.classList.add('leaflet-control-layers-expanded')
    }
  })

  // Drive badge + tooltip from data-* attributes (App.css reads them via
  // attr() into ::after and :hover::before pseudo-elements). Remove the
  // native title so the browser tooltip doesn't double up with our
  // styled one. aria-label preserves the name for screen readers.
  const apply = () => {
    toggle.setAttribute('data-badge', badge)
    toggle.setAttribute('data-tooltip', tooltip)
    toggle.setAttribute('aria-label', tooltip)
    toggle.removeAttribute('title')
  }
  apply()
  setTimeout(apply, 0)
}

/**
 * Remembers the user's layer choices in localStorage.
 *
 * Saves only after the user has actually clicked a layer checkbox. Layers
 * are also added to the map programmatically at startup and when the Devices
 * coupling rules fire, and saving on those would pin the administrator's
 * defaults into this browser, so later changes to runtime-config.json would
 * never reach it.
 *
 * The four network layers live in App state and arrive as `network`; the Env
 * layers have no App state, so their on/off is tracked here from Leaflet's
 * overlayadd / overlayremove events.
 */
function LayerPrefsSaver({ initial, network }) {
  const map = useMap()
  const touched = useRef(false)
  const env = useRef(Object.fromEntries(Object.keys(ENV_LAYER_LABELS).map((k) => [k, initial[k]])))
  const networkRef = useRef(network)
  networkRef.current = network

  const save = useCallback(() => {
    saveStoredLayers({ ...env.current, ...networkRef.current })
  }, [])

  useEffect(() => {
    const keyFor = (e) =>
      typeof e?.name === 'string'
        ? Object.keys(ENV_LAYER_LABELS).find((k) => e.name.startsWith(ENV_LAYER_LABELS[k]))
        : undefined
    // Capture phase: runs before Leaflet's own handlers on the checkbox.
    const onClick = (e) => {
      if (e.target?.matches?.('input.leaflet-control-layers-selector')) touched.current = true
    }
    const onChange = (on) => (e) => {
      const key = keyFor(e)
      if (!key) return
      env.current[key] = on
      if (touched.current) save()
    }
    const onAdd = onChange(true)
    const onRemove = onChange(false)
    const container = map.getContainer()
    container.addEventListener('click', onClick, true)
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      container.removeEventListener('click', onClick, true)
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, save])

  useEffect(() => {
    if (touched.current) save()
  }, [network.devices, network.tunnels, network.appneta, network.ncmFilter, save])

  return null
}

/**
 * Adds a "Reset to defaults" button to the bottom of both layer panels.
 *
 * Clicking it forgets this browser's saved layer choices and reloads, so the
 * map starts again from runtime-config.json `defaultLayers` (or the built-in
 * defaults). A reload rather than flipping layers in place: the in-place
 * route would fire overlayadd/overlayremove after the user has already
 * clicked a checkbox, and LayerPrefsSaver would save the defaults straight
 * back into localStorage, pinning them. Inside the Portal only the App View
 * iframe reloads, keeping its URL parameters.
 *
 * The button goes in the panel's <section>, not its overlays list, because
 * Leaflet empties and rebuilds the overlays list whenever a label changes.
 */
function LayerPrefsReset() {
  const map = useMap()
  useEffect(() => {
    const corner = map.getContainer().querySelector('.leaflet-top.leaflet-right')
    if (!corner) return
    const added = []
    corner.querySelectorAll('.leaflet-control-layers-list').forEach((list) => {
      const btn = L.DomUtil.create('button', 'layer-prefs-reset', list)
      btn.type = 'button'
      btn.textContent = 'Reset to defaults'
      btn.title = 'Forget the layer choices saved in this browser and use the configured defaults'
      L.DomEvent.disableClickPropagation(btn)
      L.DomEvent.on(btn, 'click', (e) => {
        L.DomEvent.stop(e)
        clearStoredLayers()
        window.location.reload()
      })
      added.push(btn)
    })
    return () => added.forEach((btn) => btn.remove())
  }, [map])
  return null
}

/** Same pattern as TunnelOverlayWatcher but for the Devices overlay. */
function DevicesOverlayWatcher({ onChange }) {
  const map = useMap()
  useEffect(() => {
    const matches = (e) =>
      typeof e?.name === 'string' && e.name.startsWith('Devices')
    const onAdd = (e) => { if (matches(e)) onChange(true) }
    const onRemove = (e) => { if (matches(e)) onChange(false) }
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, onChange])
  return null
}

/** Same pattern as TunnelOverlayWatcher but for the Non-Compliant Devices filter. */
function NcmFilterOverlayWatcher({ onChange }) {
  const map = useMap()
  useEffect(() => {
    const matches = (e) =>
      typeof e?.name === 'string' && e.name.startsWith('Non-Compliant Devices')
    const onAdd = (e) => { if (matches(e)) onChange(true) }
    const onRemove = (e) => { if (matches(e)) onChange(false) }
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, onChange])
  return null
}

/** Reports an overlay's on/off state, matched by its label prefix. */
function OverlayWatcher({ prefix, onChange }) {
  const map = useMap()
  useEffect(() => {
    const matches = (e) => typeof e?.name === 'string' && e.name.startsWith(prefix)
    const onAdd = (e) => { if (matches(e)) onChange(true) }
    const onRemove = (e) => { if (matches(e)) onChange(false) }
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, prefix, onChange])
  return null
}

/** Same pattern as TunnelOverlayWatcher but for the AppNeta MPs overlay. */
function AppNetaOverlayWatcher({ onChange }) {
  const map = useMap()
  useEffect(() => {
    const matches = (e) =>
      typeof e?.name === 'string' && e.name.startsWith('AppNeta MPs')
    const onAdd = (e) => { if (matches(e)) onChange(true) }
    const onRemove = (e) => { if (matches(e)) onChange(false) }
    map.on('overlayadd', onAdd)
    map.on('overlayremove', onRemove)
    return () => {
      map.off('overlayadd', onAdd)
      map.off('overlayremove', onRemove)
    }
  }, [map, onChange])
  return null
}

/**
 * After devices load, fit the map view to include all of them.
 * useMap() gives us access to the Leaflet map instance from inside the
 * MapContainer's React tree.
 *
 * Fits ONCE, on the first non-empty device list. Devices, alarms, tunnels
 * and AppNeta paths all refresh in the background; re-fitting whenever the
 * device list changed (a device added, or a duplicate record resolved
 * differently once tunnels arrive) would snap the map back to fit-all and
 * undo the operator's own pan and zoom. Reloading the App View fits again.
 *
 * Calls `onSettled` once the fit has finished moving the map, so the weather
 * overlays can wait for it instead of loading tiles for the starting view
 * and then again for the fitted one.
 */
function FitBoundsToDevices({ devices, onSettled }) {
  const map = useMap()
  const fittedRef = useRef(false)
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled
  // Stops listening if the map goes away mid-zoom.
  const cancelRef = useRef(null)
  useEffect(() => () => cancelRef.current?.(), [])
  useEffect(() => {
    if (fittedRef.current || devices.length === 0) return
    fittedRef.current = true
    let done = false
    const settle = () => {
      if (done) return
      done = true
      cancelRef.current = null
      clearTimeout(fallback)
      map.off('moveend', settle)
      onSettledRef.current?.()
    }
    map.once('moveend', settle)
    // Safety net: if the fit doesn't move the map, no moveend arrives.
    const fallback = setTimeout(settle, 1500)
    cancelRef.current = () => {
      done = true
      clearTimeout(fallback)
      map.off('moveend', settle)
    }
    fitToDevices(map, devices)
    // No cleanup here on purpose: a device or alarm update arriving mid-zoom
    // re-runs this effect (it returns straight away), and settling in the
    // cleanup would let weather tiles start before the zoom has finished.
  }, [devices, map])
  return null
}

// " + 2 gateways", and a warning sign when a configured gateway can't be drawn.
// The tooltip lists every configured gateway's status.
function GatewaySuffix({ gateways }) {
  if (!gateways) return null
  const { shown, warn } = gateways
  return (
    <>
      {shown > 0 && ` + ${shown} gateway${shown === 1 ? '' : 's'}`}
      {warn && <span className="gateway-warn"> ⚠ gateways</span>}
    </>
  )
}

// The beta App View (built with CHANNEL=beta) says so on every banner, so it
// can't be mistaken for the stable WeatherMap installed next to it.
function BetaTag({ beta }) {
  return beta ? <span className="beta-tag">BETA</span> : null
}

/**
 * Holds weather tiles back until `ready`. The empty LayerGroup is there from
 * the start so the overlay's checkbox registers (and keeps its ticked state)
 * straight away; the tile layer is added into it once the map has settled.
 */
function DeferredTiles({ ready, children }) {
  return <LayerGroup>{ready ? children : null}</LayerGroup>
}

function StatusBanner({ loading, error, count, shown, debug, refresh, gateways, beta }) {
  const title = gateways?.lines?.length ? gateways.lines.join('\n') : undefined
  if (error) {
    return (
      <div className="status-banner status-error">
        <BetaTag beta={beta} />
        Failed to load devices: {error}
      </div>
    )
  }
  if (loading) {
    return <div className="status-banner status-loading"><BetaTag beta={beta} />Loading devices…</div>
  }
  if (count === 0) {
    return (
      <div className="status-banner status-empty">
        <BetaTag beta={beta} />
        No geo-located devices found for this group context.
      </div>
    )
  }
  const what = shown != null
    ? `${shown} of ${count} device${count === 1 ? '' : 's'} · non-compliant only`
    : `${count} device${count === 1 ? '' : 's'}`
  // Background refreshes failing: the map is showing older data. Amber while
  // retrying, red once it has gone on too long (see lib/refreshHealth.js).
  if (refresh && refresh.level !== 'ok') {
    const since = refresh.since != null ? ` since ${clockTime(refresh.since)}` : ''
    return (
      <div className={`status-banner ${refresh.level === 'failed' ? 'status-error' : 'status-empty'}`} title={title}>
        <BetaTag beta={beta} />
        {what}
        <GatewaySuffix gateways={gateways} />
        {' · '}{refresh.source} not updated{since}
        {refresh.level === 'failed' ? ' — reload this page; if it persists, check the Portal session' : ' — retrying'}
      </div>
    )
  }
  return (
    <div className="status-banner status-ok" title={title}>
      <BetaTag beta={beta} />
      {what}
      <GatewaySuffix gateways={gateways} />
      {refresh?.updatedAt != null && ` · updated ${clockTime(refresh.updatedAt)}`}
      {debug && ' (debug mode — using sample data)'}
    </div>
  )
}

// "5:24 PM" or "17:24", in the viewer's own locale and time zone.
function clockTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
