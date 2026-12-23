import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { owmApiKeyFrom } from '../src/lib/weatherTiles.js'

test('no OpenWeatherMap key unless a non-blank string is configured', () => {
  assert.equal(owmApiKeyFrom({ owmApiKey: '' }), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: '   ' }), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: null }), '')
  assert.equal(owmApiKeyFrom({}), '')
  assert.equal(owmApiKeyFrom(undefined), '')
  assert.equal(owmApiKeyFrom({ owmApiKey: ' abc123 ' }), 'abc123')
})

test('the shipped runtime-config.json carries no OpenWeatherMap key', () => {
  const shipped = JSON.parse(readFileSync(new URL('../public/runtime-config.json', import.meta.url), 'utf8'))
  assert.ok('owmApiKey' in shipped, 'owmApiKey stays in the file, so setup.sh can fill it in')
  assert.equal(shipped.owmApiKey, '')
})
