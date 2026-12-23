import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { useMap } from 'react-leaflet'

/** Fit the map to these devices: the view WeatherMap opens with, and what the "Re-center map" button returns to. */
export function fitToDevices(map, devices) {
  if (!devices.length) return false
  map.fitBounds(L.latLngBounds(devices.map((d) => [d.latitude, d.longitude])), { padding: [40, 40], maxZoom: 12 })
  return true
}

/**
 * Puts the map back where it was when a popup that moved it closes (see src/lib/popupView.js). The close is acted on
 * a moment later, so clicking straight from one device to another doesn't bounce the map in between.
 */
export function PopupViewKeeper({ memory }) {
  const map = useMap()
  useEffect(() => {
    let timer = null
    const handlers = {
      popupopen: () => memory.popupOpen(),
      autopanstart: () => memory.autopanStart({ center: map.getCenter(), zoom: map.getZoom() }),
      moveend: () => memory.moveEnd(),
      dragstart: () => memory.userMove(),
      zoomstart: () => memory.userMove(),
      popupclose: () => {
        memory.popupClose()
        clearTimeout(timer)
        timer = setTimeout(() => {
          const view = memory.settleClose()
          if (view) map.setView(view.center, view.zoom, { animate: true })
        }, 50)
      },
    }
    map.on(handlers)
    return () => { clearTimeout(timer); map.off(handlers) }
  }, [map, memory])
  return null
}

/**
 * A "Re-center map" button under the zoom buttons: closes any popup and fits the map to every device. Its tooltip
 * is drawn by CSS (.show-all-control) so it shows at once on hover; a browser title tooltip comes late or, inside
 * the Portal's frame, not at all.
 */
export function ShowAllControl({ devices, memory }) {
  const map = useMap()
  const devicesRef = useRef(devices)
  devicesRef.current = devices
  useEffect(() => {
    const Control = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const bar = L.DomUtil.create('div', 'leaflet-bar show-all-control')
        const button = L.DomUtil.create('a', '', bar)
        button.href = '#'
        button.setAttribute('role', 'button')
        button.setAttribute('aria-label', 'Re-center map')
        button.dataset.tip = 'Re-center map'
        button.innerHTML = '&#8962;'
        L.DomEvent.disableClickPropagation(bar)
        L.DomEvent.on(button, 'click', (e) => {
          L.DomEvent.preventDefault(e)
          memory.reset()
          map.closePopup()
          fitToDevices(map, devicesRef.current)
        })
        return bar
      },
    })
    const control = new Control()
    control.addTo(map)
    return () => { control.remove() }
  }, [map, memory])
  return null
}
