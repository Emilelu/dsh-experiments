import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, progressDecision, routeUpdate } from './index.js'

function harness() {
  const listeners = new Map()
  const effects = []
  const ctx = {
    llm: { stream: () => (async function* () {}) },
    agents: { get: () => undefined, turnBoundaryOf: () => ({ lastStepStartSeq: 1 }) },
    agentPresets: { serviceFor: () => undefined },
    sessions: { get: () => undefined, flush: async () => true },
    logger: { warn: () => {} },
    on(name, handler) { listeners.set(name, handler); return () => listeners.delete(name) },
    effect(fn) { effects.push(fn); return () => {} },
    get() { return undefined },
  }
  return { ctx, listeners, effects }
}

test('routeUpdate changes only retry and window fields', () => {
  const current = { providers: { p: { models: [{ id: 'm', contextWindow: 10, maxTokens: 5 }], other: 1 } } }
  const next = routeUpdate(current, { provider: 'p', model: 'm', contextWindow: 99 })
  assert.equal(next.providers.p.models[0].contextWindow, 99)
  assert.equal(next.providers.p.models[0].maxTokens, 5)
  assert.equal(next.providers.p.other, 1)
  assert.equal(next.providers.p.retryPolicy.mode, 'normal')
  assert.equal(current.providers.p.models[0].contextWindow, 10)
})

test('progressDecision requires a durable surface replacement', () => {
  assert.deepEqual(progressDecision(1, 2, { kind: 'retry' }), { kind: 'retry' })
  assert.equal(progressDecision(1, 1, { kind: 'retry' }), undefined)
  assert.equal(progressDecision(1, 2, undefined), undefined)
})

test('request-error gate delegates once then requires progress', async () => {
  const { ctx, listeners, effects } = harness()
  let generation = 1
  let calls = 0
  const agent = { id: 's', session: { requestHeader: () => ({ config: { provider: 'p', model: 'm' } }), surface: { get replaceGeneration() { return generation } } } }
  const handler = (name) => listeners.get(name)
  apply(ctx, { provider: 'p', model: 'm', contextWindow: 200000, configureRoute: false, reportDirectory: './test-reports/' })
  await handler('agent/request-error')({ agent, failure: { code: 'CONTEXT_WINDOW_EXCEEDED' }, signal: new AbortController().signal },
    async () => { calls += 1; return { kind: 'retry' } })
  assert.equal(calls, 1, 'gate lets the downstream compressor run once')
  const second = await handler('agent/request-error')({ agent, failure: { code: 'CONTEXT_WINDOW_EXCEEDED' }, signal: new AbortController().signal },
    async () => { calls += 1; generation += 1; return { kind: 'retry' } })
  assert.equal(second, undefined, 'same generation cannot be retried forever')
  assert.equal(calls, 1, 'downstream not called twice without progress')
  for (const fn of effects) await fn()
})

test('preflight rejects an oversized loop request without calling the adapter', async () => {
  const { ctx, listeners, effects } = harness()
  apply(ctx, { provider: 'p', model: 'm', contextWindow: 200000, configureRoute: false, chunkBytes: 500000, reportDirectory: './test-reports/' })
  let adapters = 0
  const stream = listeners.get('llm/stream')
  const result = stream({ provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(800000) }] }], maxTokens: 128000 }, () => { adapters += 1; return (async function* () {})() })
  const chunks = []
  for await (const chunk of result) chunks.push(chunk)
  assert.equal(adapters, 0)
  assert.equal(chunks[0].type, 'finish')
  assert.equal(chunks[0].reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
  for (const fn of effects) await fn()
})
