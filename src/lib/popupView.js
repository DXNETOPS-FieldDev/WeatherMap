/**
 * Putting the map back after a popup moved it. To fit a tall popup (a long alarm list) Leaflet pans the map, and
 * nothing pans it back: closing the popup left the operator looking at Greenland (seen on a lab Portal 2026-12-23).
 *
 * PopupViewMemory follows Leaflet's events and says which view to return to when the popup closes:
 * the view from just before the first auto-pan, unless the operator dragged or zoomed the map themselves meanwhile.
 * Clicking straight from one device to another closes and opens popups in the same tick, so a close is only acted
 * on once it has "settled" (settleClose, called a moment later) with no popup open again.
 */
export class PopupViewMemory {
  constructor() { this.reset() }

  reset() {
    this.saved = null        // { center, zoom } before the first auto-pan of this popup session
    this.autopanning = false // between autopanstart and its moveend: those moves are not the user's
    this.userMoved = false
    this.open = false
  }

  popupOpen() { this.open = true }

  /** Leaflet fires autopanstart before it pans, so `view` is still the operator's own view. */
  autopanStart(view) {
    if (!this.saved && !this.userMoved) this.saved = view
    this.autopanning = true
  }

  moveEnd() { this.autopanning = false }

  /** A drag or zoom that the auto-pan didn't cause. */
  userMove() {
    if (this.autopanning) return
    if (this.saved || this.open) this.userMoved = true
  }

  popupClose() { this.open = false }

  /** Called shortly after a close: the view to return to, or null. Ends the session either way. */
  settleClose() {
    if (this.open) return null
    const view = this.saved && !this.userMoved ? this.saved : null
    this.reset()
    return view
  }
}
