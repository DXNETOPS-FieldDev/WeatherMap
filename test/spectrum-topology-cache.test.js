import { test } from 'node:test'
import assert from 'node:assert/strict'

// spectrum.js reads window.location for the proxy mode and calls fetch.
globalThis.window = { location: { search: '' } }
const calls = []
globalThis.fetch = async (url) => {
  const path = decodeURIComponent(String(url).match(/path=([^&]*)/)?.[1] || '')
  calls.push(path)
  const json = (body) => ({ ok: true, json: async () => body })
  if (path === 'restful/models') {
    return json({ 'model-response-list': { 'model-responses': { model: [
      { '@mh': '0x1', attribute: [{ '@id': '0x1006e', $: 'rtr-a' }] },
      { '@mh': '0x2', attribute: [{ '@id': '0x1006e', $: 'rtr-b' }] },
    ] } } })
  }
  if (path === 'restful/alarms') return json({})
  return json({}) // interface enumeration: no children
}

const { fetchSpectrumAlarmsForDevices } = await import('../src/api/spectrum.js')
const count = (p) => calls.filter((c) => c === p).length

test('alarm refreshes reuse the cached Spectrum handles: one request each', async () => {
  const names = ['rtr-a', 'rtr-b']
  await fetchSpectrumAlarmsForDevices(names, { topologyMaxAgeMs: 60000 })
  const firstLoad = calls.length
  assert.equal(count('restful/models'), 1)
  assert.ok(firstLoad >= 4, `first load walks the topology (got ${firstLoad} requests)`)

  calls.length = 0
  await fetchSpectrumAlarmsForDevices(['rtr-b', 'rtr-a'], { topologyMaxAgeMs: 60000 })
  assert.deepEqual(calls, ['restful/alarms'])
})

test('a different device list, or no caching, walks the topology again', async () => {
  calls.length = 0
  await fetchSpectrumAlarmsForDevices(['rtr-a'], { topologyMaxAgeMs: 60000 })
  assert.equal(count('restful/models'), 1)
  calls.length = 0
  await fetchSpectrumAlarmsForDevices(['rtr-a'], { topologyMaxAgeMs: 0 })
  assert.equal(count('restful/models'), 1)
})
