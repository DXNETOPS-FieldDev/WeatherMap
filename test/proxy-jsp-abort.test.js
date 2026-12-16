import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

// A proxy that streams the upstream body with response.getOutputStream() must not
// call response.getWriter() once streaming has started. When the browser drops the
// connection mid-response (a page reload), the copy loop throws; a catch block that
// then calls getWriter() throws IllegalStateException: STREAM, and Jetty logs a full
// stack trace for every dropped request. Reproduced on the dev Portal 2026-12-16.
//
// JSPs can't run under node, so this checks the source: every streaming proxy sets a
// flag as soon as it opens the response stream, and its "Proxy error" fallback only
// writes when that flag is still false.

const dir = new URL('../public/', import.meta.url)
const jsps = readdirSync(dir).filter((f) => f.endsWith('.jsp'))
const streaming = jsps.filter((f) => readFileSync(new URL(f, dir), 'utf8').includes('response.getOutputStream()'))

test('the streaming proxies are the ones we expect', () => {
  assert.deepEqual(streaming.sort(), ['appneta-proxy.jsp', 'da-proxy.jsp', 'spectrum-proxy.jsp'])
})

for (const f of streaming) {
  test(`${f}: no getWriter() after the response stream has been opened`, () => {
    const src = readFileSync(new URL(f, dir), 'utf8')

    const open = src.indexOf('response.getOutputStream()')
    const nextLines = src.slice(open, open + 200)
    assert.match(nextLines, /streaming = true;/, 'streaming flag must be set right after getOutputStream()')

    const write = src.indexOf('response.getWriter().write("Proxy error')
    assert.ok(write > open, 'Proxy error fallback not found after the streaming code')
    const catchStart = src.lastIndexOf('catch (Exception e) {', write)
    const block = src.slice(catchStart, write)
    assert.match(block, /if \(!streaming\b/, 'Proxy error fallback must be guarded by if (!streaming ...)')
  })
}
