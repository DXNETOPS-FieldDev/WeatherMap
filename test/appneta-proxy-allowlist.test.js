import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The allow-list regex read out of the JSP itself (Java string escapes undone), so this checks the shipped file.
const jsp = readFileSync(new URL('../public/appneta-proxy.jsp', import.meta.url), 'utf8')
const src = /ALLOWED_PATH = Pattern\.compile\(\s*"((?:[^"\\]|\\.)*)"\s*\)/.exec(jsp)[1].replace(/\\\\/g, '\\')
const allowed = new RegExp(src)

test('the AppNeta proxy lets through the paths WeatherMap calls', () => {
  for (const p of ['v3/path', 'v3/path/data', 'v3/path/308108', 'v3/path/308108/data', 'v3/path/308108/traceRoute',
    'v3/traceRoute/308108/1797442035389', 'v4/networkPath', 'v4/monitoringPoint/1099511682187']) {
    assert.ok(allowed.test(p), p)
  }
})

test('and nothing else', () => {
  for (const p of ['v3/traceRoute', 'v3/traceRoute/308108', 'v3/path/308108/traceRoute/tcp', 'v3/diagnostic',
    'v3/organization', 'v4/test/traceroute', 'v3/path/../organization', 'v3/traceRoute/1/2/3', '/v3/path']) {
    assert.ok(!allowed.test(p), p)
  }
})
