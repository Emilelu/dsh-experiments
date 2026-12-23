import fs from 'node:fs/promises'
import { boundedSummary } from './summary-core.mjs'

export const inject = ['llm', 'agents', 'agentPresets', 'sessions']

const DEFAULTS = {
  provider: 'magpie-remote',
  model: 'xingchi/gpt-6.1-sol',
  contextWindow: 921467,
  chunkBytes: 500000,
  maxCalls: 64,
  maxLevels: 8,
  summaryMaxTokens: 8192,
  finalMaxTokens: 16384,
  configureRoute: false,
  repairSessionId: '',
  repairOnce: true,
  selfTest: false,
  reportDirectory: './reports/',
}
const invisible = /[\s\u200b-\u200f\u2060\ufeff]/g
const validText = text => typeof text === 'string' && text.replace(invisible, '').length > 0

function checkedConfig(raw = {}) {
  const config = { ...DEFAULTS, ...raw }
  for (const key of ['contextWindow', 'chunkBytes', 'maxCalls', 'maxLevels', 'summaryMaxTokens', 'finalMaxTokens']) {
    if (!Number.isSafeInteger(config[key]) || config[key] <= 0) throw new Error(`context-guard: ${key} must be a positive integer`)
  }
  return config
}

export function progressDecision(before, after, decision) {
  return after > before && decision?.kind === 'retry' ? decision : undefined
}

export function routeUpdate(current, config) {
  const next = structuredClone(current)
  const route = next.providers?.[config.provider]
  if (!route) throw new Error(`Configured provider ${config.provider} is missing`)
  const model = route.models?.find(row => row.id === config.model)
  if (!model) throw new Error(`Configured model ${config.model} is missing`)
  model.contextWindow = config.contextWindow
  route.retryPolicy = {
    mode: 'normal',
    maxRetries: 3,
    retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
    backoff: { initialDelayMs: 1000, maxDelayMs: 30000, jitterRatio: 0.2 },
  }
  return next
}

/** Minimal streaming assembler: this bundle deliberately depends only on ctx services. */
function assembleChunks(chunks) {
  const blocks = []
  const text = []
  let finish
  return (async () => {
    for await (const chunk of chunks) {
      if (chunk.type === 'text-delta') text.push(chunk.text)
      else if (chunk.type === 'block-end') blocks.push(chunk.block)
      else if (chunk.type === 'finish') finish = chunk.reason
    }
    return { blocks, text: text.join(''), finish }
  })()
}

function llmFailure(failure) {
  const error = new Error(failure?.message ?? 'Model request failed')
  error.code = failure?.code ?? 'LLM_ERROR'
  if (failure?.status !== undefined) error.status = failure.status
  return error
}

export function apply(ctx, rawConfig = {}) {
  const config = checkedConfig(rawConfig)
  const lifetime = new AbortController()
  const reportBase = new URL(config.reportDirectory, import.meta.url)
  const running = new Set()
  const status = {
    version: '0.1.0',
    enabledAt: new Date().toISOString(),
    provider: config.provider,
    model: config.model,
    contextWindow: config.contextWindow,
    summaries: 0,
    stage: 'activating',
  }
  let writes = Promise.resolve()
  const record = patch => {
    Object.assign(status, patch, { updatedAt: new Date().toISOString() })
    const snapshot = JSON.stringify(status, null, 2) + '\n'
    writes = writes.catch(() => {}).then(async () => {
      await fs.mkdir(reportBase, { recursive: true, mode: 0o700 })
      await fs.writeFile(new URL('status.pending', reportBase), snapshot, { mode: 0o600 })
      await fs.rename(new URL('status.pending', reportBase), new URL('status.json', reportBase))
    }).catch(() => { try { ctx.logger.warn('Context guard could not persist diagnostic status') } catch {} })
    return writes
  }
  const track = promise => {
    running.add(promise)
    promise.finally(() => running.delete(promise)).catch(() => {})
    return promise
  }

  async function invoke(options) {
    const signal = options.signal ? AbortSignal.any([lifetime.signal, options.signal]) : lifetime.signal
    const assembled = await assembleChunks(ctx.llm.stream({ ...options, signal }))
    signal.throwIfAborted()
    if (assembled.finish === undefined) throw llmFailure({ code: 'STREAM_CLOSED', message: 'Summary stream closed before a terminal result' })
    if (assembled.finish.kind === 'error' || assembled.finish.kind === 'aborted') throw llmFailure(assembled.finish.failure)
    if (assembled.finish.kind !== 'stop') throw llmFailure({ code: 'CONTEXT_GUARD_INCOMPLETE', message: `Incomplete bounded summary: ${assembled.finish.kind}` })
    const blocks = assembled.blocks.length > 0 ? assembled.blocks : [{ type: 'text', text: assembled.text }]
    if (blocks.some(block => block.type !== 'text' && block.type !== 'reasoning')) throw llmFailure({ code: 'CONTEXT_GUARD_INCOMPLETE', message: 'Bounded summary returned non-text output' })
    const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n') || assembled.text
    if (!validText(text)) throw llmFailure({ code: 'EMPTY_RESPONSE', message: 'Bounded summary returned empty content' })
    return { text, finish: 'stop' }
  }

  const retries = new WeakMap()
  ctx.on('agent/pre-step', ({ agent }, next) => {
    retries.delete(agent)
    return next()
  })
  ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
    if (failure.code !== 'CONTEXT_WINDOW_EXCEEDED') return next()
    const header = agent.session.requestHeader()?.config
    if (header?.provider !== config.provider || header?.model !== config.model) return next()
    const before = agent.session.surface.replaceGeneration
    const key = `${before}:${header.provider}:${header.model}`
    const previous = retries.get(agent)
    if ((previous?.attempts ?? 0) >= 2 || previous?.key === key) return undefined
    retries.set(agent, { key, attempts: (previous?.attempts ?? 0) + 1 })
    const decision = await next()
    signal.throwIfAborted()
    return progressDecision(before, agent.session.surface.replaceGeneration, decision)
  }, { prepend: true })

  ctx.on('llm/stream', function (options, next) {
    if (options.provider !== config.provider || options.model !== config.model) return next()
    // Conversation requests carry no auxiliary purpose. Hand-built
    // summarization/verification requests always name one.
    if (options.purpose === undefined) {
      const serialized = JSON.stringify({ messages: options.messages, system: options.system, tools: options.tools, toolHistory: options.toolHistory })
      let wide = 0
      for (let index = 0; index < serialized.length; index += 1) if (serialized.charCodeAt(index) > 127) wide += 1
      const estimatedTokens = Math.ceil((serialized.length - wide) / 4) + wide
      const budget = Math.max(16000, config.contextWindow - (options.maxTokens ?? 128000) - 65536)
      if (estimatedTokens > budget) {
        return (async function* () {
          yield {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: {
                code: 'CONTEXT_WINDOW_EXCEEDED',
                message: 'Conservative context preflight requires a durable history compaction before dispatch.',
              },
            },
          }
        })()
      }
      return next()
    }
    if (options.purpose !== 'compaction') return next()
    return (async function* () {
      const signal = options.signal ? AbortSignal.any([options.signal, lifetime.signal]) : lifetime.signal
      const work = boundedSummary(options, {
        ...config,
        maxInputBytes: config.chunkBytes,
        mapMaxTokens: config.summaryMaxTokens,
        maxOutputBytes: 65536,
        reasoningEffort: 'off',
      }, invoke, signal, detail => {
        void record({ stage: 'summarizing', activeSession: options.sessionId, progress: detail })
      })
      const result = await track(work)
      await record({ summaries: status.summaries + 1, stage: 'summary-complete', lastSummary: result.stats })
      const text = result.text
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      // Multiple map/reduce calls are not one provider usage anchor.
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }, { prepend: true })

  async function bootstrap() {
    await record({ stage: 'configuring' })
    if (config.configureRoute) {
      const editor = ctx.get('configEditor')
      if (!editor) throw new Error('configEditor service is unavailable')
      const entries = editor.entries()
      const entry = entries.find(row => row.options.id === 'llm-pi-ai')
      if (!entry) throw new Error(`Model provider configuration entry unavailable; ids=${entries.map(row => row.options.id).join(',')}`)
      await editor.edit(entry, current => {
        lifetime.signal.throwIfAborted()
        return routeUpdate(current, config)
      })
      const info = await ctx.llm.resolveModelInfo(config.provider, config.model, lifetime.signal)
      const policy = ctx.llm.providerRetryPolicy(config.provider)
      if (info.context?.contextWindow !== config.contextWindow || policy.mode !== 'normal') {
        throw new Error('Live model configuration verification failed')
      }
      await record({
        configured: {
          contextWindow: info.context.contextWindow,
          maxTokens: info.defaultMaxTokens,
          retryPolicy: policy,
        },
        stage: 'configured',
      })
    }
    // Always read the live adapter registration: this catches a stale profile
    // patch or an unapplied configuration without changing any file.
    const liveInfo = await ctx.llm.resolveModelInfo(config.provider, config.model, lifetime.signal)
    const livePolicy = ctx.llm.providerRetryPolicy(config.provider)
    const liveRoute = {
      contextWindow: liveInfo.context?.contextWindow,
      maxTokens: liveInfo.defaultMaxTokens,
      retryMode: livePolicy.mode,
      maxRetries: livePolicy.maxRetries,
      retryableCodes: livePolicy.retryableCodes,
    }
    await record({ liveRoute, stage: 'route-check' })
    if (liveRoute.contextWindow !== config.contextWindow || liveRoute.retryMode !== 'normal') {
      throw new Error('Live model route does not match the configured guard budget')
    }
    if (config.selfTest) {
      const probe = await invoke({
        provider: config.provider,
        model: config.model,
        maxTokens: 1024,
        purpose: 'compaction',
        messages: [{
          role: 'user',
          content: [{ type: 'text', text: 'Synthetic compaction self-test. The only fact is: the guard is installed. Produce a short checkpoint. ' + ' filler'.repeat(4000) }],
        }],
      })
      await record({ selfTest: { ok: validText(probe.text), chars: probe.text.length }, stage: 'self-test' })
    }
    return track(repair())
  }

  async function repair() {
    lifetime.signal.throwIfAborted()
    if (!config.repairSessionId) return record({ stage: 'ready' })
    const donePath = new URL(`repaired-${encodeURIComponent(config.repairSessionId)}.json`, reportBase)
    if (config.repairOnce) {
      try {
        await fs.access(donePath)
        return record({ stage: 'ready', repair: { sessionId: config.repairSessionId, result: 'already-repaired; use /compact for another checkpoint' } })
      } catch {}
    }
    const agent = ctx.agents.get(config.repairSessionId)
    if (!agent) return record({ stage: 'ready', repair: { sessionId: config.repairSessionId, result: 'not-live; retry /compact when opened' } })
    const session = agent.session
    const boundaries = ctx.agents.turnBoundaryOf(session)
    const recent = session.snapshotEvents(Math.max(0, session.seq - 120))
    const lastFailure = recent.findLast(event => event.type === 'llm/retry')
    const lastSuccess = recent.findLast(event => event.type === 'assistant/message')
    if (agent.status === 'running') {
      if (lastFailure?.data?.failure?.code !== 'CONTEXT_WINDOW_EXCEEDED'
        || lastFailure.data.provider !== config.provider
        || lastFailure.seq < (boundaries.lastStepStartSeq ?? session.seq)
        || (lastSuccess && lastSuccess.seq > lastFailure.seq)) {
        return record({ stage: 'ready', repair: { sessionId: agent.id, result: 'busy-with-unrelated-work; not interrupted' } })
      }
      lifetime.signal.throwIfAborted()
      agent.cancel({ kind: 'hook', reason: 'Stop confirmed context-overflow retry loop for safe maintenance' }, { keepInbox: true })
      await Promise.race([agent.whenIdle(), new Promise((_, reject) => {
        const handle = setTimeout(() => reject(new Error('Agent did not become idle in 60s')), 60000)
        agent.whenIdle().finally(() => clearTimeout(handle)).catch(() => {})
      })])
    }
    const engine = ctx.agentPresets.serviceFor(agent, 'compaction') ?? agent.ctx.get('compaction')
    if (!engine) throw new Error('Agent-scoped compaction service is unavailable')
    const before = { events: session.seq, surfaceNodes: session.surface.nodes.length, generation: session.surface.replaceGeneration }
    await record({ stage: 'repairing', repair: { sessionId: agent.id, before } })
    const result = await engine.compactNow(agent, lifetime.signal)
    if (!result) throw new Error('No safe compactable history range; original log unchanged')
    await ctx.sessions.flush(session)
    const after = { events: session.seq, surfaceNodes: session.surface.nodes.length, generation: session.surface.replaceGeneration }
    await record({ stage: 'verifying', repair: { sessionId: agent.id, before, after, compactionId: result.compactionId } })
    await fs.writeFile(donePath, JSON.stringify({ compactionId: result.compactionId, before, after }), { mode: 0o600 })
    const verification = await agent.runMaintenance(agentSignal => invoke({
      provider: config.provider,
      model: config.model,
      reasoningEffort: 'off',
      maxTokens: 128000,
      purpose: 'context-guard-verification',
      sessionId: agent.id,
      tools: session.requestHeader()?.tools,
      toolHistory: session.toolHistory(),
      messages: [...session.deriveMessages(), {
        role: 'user',
        content: [{ type: 'text', text: 'Diagnostic only. Do not resume any task or call tools. Reply exactly OK to confirm this context was accepted.' }],
      }],
      signal: AbortSignal.any([lifetime.signal, agentSignal]),
    }))
    if (verification.text.trim() !== 'OK') throw new Error('History acceptance check did not return OK; checkpoint was committed safely')
    await record({
      stage: 'ready',
      repair: {
        sessionId: agent.id,
        before,
        after,
        compactionId: result.compactionId,
        verified: true,
        reply: 'OK',
        result: 'recovered',
      },
    })
  }

  // Defer until bundle installation releases the HMR/profile lock.
  const startHandle = setTimeout(() => {
    bootstrap().catch(error => {
      if (!lifetime.signal.aborted) void record({
        stage: 'error',
        error: 'Initialization or maintenance failed; original session events are retained. Inspect compaction diagnostics before retrying.',
        detail: String(error?.message ?? error).slice(0, 500),
        detailCode: error?.code,
      })
    })
  }, 2000)
  ctx.effect(() => async () => {
    clearTimeout(startHandle)
    lifetime.abort(new Error('Context guard unloaded'))
    await Promise.allSettled([...running])
    await writes.catch(() => {})
  })
  void record({ stage: 'installed; initialization deferred' })
}
