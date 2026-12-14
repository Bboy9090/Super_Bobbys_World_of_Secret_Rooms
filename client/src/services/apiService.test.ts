import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { sendCommand, checkHealth, isApiResponse } from './apiService.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return impl(url, init)
  }) as typeof fetch
  return calls
}

test('sendCommand returns the backend body when it is a well-formed response', async () => {
  stubFetch(async () => new Response(JSON.stringify({ success: true, data: [{ id: 'd1', name: 'Dock', status: 'ok' }] }), { status: 200 }))
  const result = await sendCommand<{ id: string }[]>({ type: 'listDevices' })
  assert.equal(result.success, true)
  assert.deepEqual(result.data, [{ id: 'd1', name: 'Dock', status: 'ok' }])
})

test('sendCommand POSTs the command as JSON to /api/command', async () => {
  const calls = stubFetch(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))
  await sendCommand({ type: 'getDeviceState', deviceId: 'd9' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/command')
  assert.equal(calls[0].init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { type: 'getDeviceState', deviceId: 'd9' })
})

test('HTTP failure is reported as failure with the status, never as success', async () => {
  stubFetch(async () => new Response('boom', { status: 500, statusText: 'Internal Server Error' }))
  const result = await sendCommand({ type: 'listDevices' })
  assert.equal(result.success, false)
  assert.match(result.error ?? '', /HTTP 500/)
})

test('network rejection is reported as failure with the underlying message', async () => {
  stubFetch(async () => { throw new TypeError('fetch failed') })
  const result = await sendCommand({ type: 'listDevices' })
  assert.equal(result.success, false)
  assert.equal(result.error, 'fetch failed')
})

test('unparseable success body is reported as failure, not thrown', async () => {
  stubFetch(async () => new Response('<html>proxy error</html>', { status: 200 }))
  const result = await sendCommand({ type: 'listDevices' })
  assert.equal(result.success, false)
  assert.ok(result.error && result.error.length > 0)
})

test('body missing a boolean success field is rejected as malformed', async () => {
  stubFetch(async () => new Response(JSON.stringify({ data: 'looks fine' }), { status: 200 }))
  const result = await sendCommand({ type: 'listDevices' })
  assert.equal(result.success, false)
  assert.equal(result.error, 'Malformed response from backend')
  assert.equal(result.data, undefined)
})

test('body whose success is a string (not boolean) is rejected as malformed', async () => {
  stubFetch(async () => new Response(JSON.stringify({ success: 'yes' }), { status: 200 }))
  const result = await sendCommand({ type: 'listDevices' })
  assert.equal(result.success, false)
  assert.equal(result.error, 'Malformed response from backend')
})

test('JSON array and null bodies are rejected as malformed', async () => {
  for (const body of ['[]', 'null', '"ok"']) {
    stubFetch(async () => new Response(body, { status: 200 }))
    const result = await sendCommand({ type: 'listDevices' })
    assert.equal(result.success, false, `body ${body}`)
    assert.equal(result.error, 'Malformed response from backend', `body ${body}`)
  }
})

test('isApiResponse accepts only boolean success with optional string error', () => {
  assert.equal(isApiResponse({ success: true }), true)
  assert.equal(isApiResponse({ success: false, error: 'x' }), true)
  assert.equal(isApiResponse({ success: false, error: 42 }), false)
  assert.equal(isApiResponse({ success: 1 }), false)
  assert.equal(isApiResponse(undefined), false)
})

test('checkHealth is true only for an OK response', async () => {
  stubFetch(async () => new Response('ok', { status: 200 }))
  assert.equal(await checkHealth(), true)
})

test('checkHealth is false for a 503 and for a network failure', async () => {
  stubFetch(async () => new Response('down', { status: 503 }))
  assert.equal(await checkHealth(), false)
  stubFetch(async () => { throw new TypeError('ECONNREFUSED') })
  assert.equal(await checkHealth(), false)
})
