import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { CacheHit, CacheTtl } from '../types'

// The tag declines what the first version stored (no `tokens`).
const last = atom({ plugin: 'cache-clock', key: 'last' } as const, null, { shape: 'hit-2' })
const spent = atom({ plugin: 'cache-clock', key: 'spentUsd' } as const, 0)
const tick = atom({ plugin: 'cache-clock', key: 'tick' } as const, 0)

const TTL_MS: Record<CacheTtl, number> = { '5m': 300_000, '1h': 3_600_000 }
const REFRESH_MS = 120_000
const AMBER_MS = 20 * 60_000
const RED_MS = 5 * 60_000
const WARN_MS = 2 * 60_000

// List prices, USD per million tokens (first-party API, Nov 2026). Cache writes are
// 1.25x input for 5 minutes and 2x for 1 hour; the read rate is set per model.
// Longest key first, so `claude-opus-5-5` matches before `claude-opus-5`.
const PRICES: ReadonlyArray<readonly [string, { input: number; read: number }]> = [
  ['claude-mythos-5-2', { input: 8, read: 0.2 }],
  ['claude-mythos-5-1', { input: 10, read: 0.25 }],
  ['claude-fable-5-2', { input: 8, read: 0.2 }],
  ['claude-fable-5-1', { input: 10, read: 0.25 }],
  ['claude-sonnet-5-5', { input: 2, read: 0.1 }],
  ['claude-sonnet-4-6', { input: 3, read: 0.3 }],
  ['claude-haiku-5-5', { input: 0.1, read: 0.01 }],
  ['claude-haiku-4-5', { input: 1, read: 0.1 }],
  ['claude-opus-5-5', { input: 4, read: 0.2 }],
  ['claude-opus-4-8', { input: 5, read: 0.5 }],
  ['claude-opus-4-7', { input: 5, read: 0.5 }],
  ['claude-opus-4-6', { input: 5, read: 0.5 }],
  ['claude-mythos-5', { input: 10, read: 1 }],
  ['claude-fable-5', { input: 10, read: 1 }],
  ['claude-sonnet-5', { input: 2, read: 0.2 }],
  ['claude-opus-5', { input: 5, read: 0.5 }],
]

// One-shot timers for the next colour change and the 2-minute warning; set again per request.
let pending: Timer[] = []

function priceOf(model: string) {
  const found = PRICES.find(([key]) => model.includes(key))

  return found === undefined ? undefined : found[1]
}

function writeRate(input: number, ttl: CacheTtl): number {
  return input * (ttl === '1h' ? 2 : 1.25)
}

function usd(n: number): string {
  return n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`
}

function tokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`
}

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`

  return `${Math.floor(min / 60)}h ${min % 60}m ago`
}

function leftOf(hit: CacheHit, now: number): number {
  return hit.at + TTL_MS[hit.ttl] - now
}

/** Cache state and timer, and their RAG colour. */
function stateOf(hit: CacheHit, now: number): { text: string; color: 'success' | 'warning' | 'error' } {
  const leftMs = leftOf(hit, now)
  if (leftMs <= 0) return { text: `○ cold, expired ${ago(-leftMs)}`, color: 'error' }

  const timer = leftMs <= WARN_MS ? 'expires in <2m' : `~${Math.floor(leftMs / 60_000)}m left`
  const color = leftMs > AMBER_MS ? 'success' : leftMs > RED_MS ? 'warning' : 'error'

  return { text: `● warm, ${timer}`, color }
}

function detailOf(hit: CacheHit, spentUsd: number): string {
  const head = ` (${hit.ttl}) · ${tokens(hit.tokens)} tok`
  const price = priceOf(hit.model)
  if (price === undefined) return `${head} · no price for ${hit.model}`

  const reload = (hit.tokens / 1e6) * writeRate(price.input, hit.ttl)

  return `${head} · spent ~${usd(spentUsd)} · reload ~${usd(reload)} (est.)`
}

/** Stamps the time, which redraws the row. */
async function refresh($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  await update($, tick, () => now)
}

async function warn($: EngineInterface): Promise<void> {
  const hit = await read($, last)
  if (hit === null) return

  const price = priceOf(hit.model)
  const cost =
    price === undefined
      ? 'a full cache write'
      : `~${usd((hit.tokens / 1e6) * writeRate(price.input, hit.ttl))} (est.)`
  const text = `Prompt cache (${tokens(hit.tokens)} tokens) expires in about 2 minutes. Reloading it costs ${cost}.`
  const sent = await $.ui.notify(text, { title: 'Prompt cache', key: 'cache-expiring' })
  if (!sent.isSent) $.ui.toast(text, { timeoutMs: 10_000 })
  await refresh($)
}

/** Sets one-shot timers for the amber and red changes, the warning and expiry. */
async function schedule($: EngineInterface): Promise<void> {
  for (const timer of pending) timer.cancel()
  pending = []

  const hit = await read($, last)
  if (hit === null) return

  const leftMs = leftOf(hit, await $.clock.now())
  for (const mark of [AMBER_MS, RED_MS, 0]) {
    if (leftMs > mark) pending.push($.clock.after(leftMs - mark + 500, () => refresh($)))
  }
  if (leftMs > WARN_MS) pending.push($.clock.after(leftMs - WARN_MS, () => warn($)))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    $.ui.status(undefined)
    await refresh($)
    await schedule($)
    $.clock.every(REFRESH_MS, () => refresh($))

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    // Subagents keep caches of their own; only the main conversation counts here.
    if (e.agentId !== undefined) return yield* next(e)

    const at = await $.clock.now()
    const result = yield* next(e)
    const usage = result.usage
    if (usage === null) return result

    const has5m = usage.ephemeral_5m_input_tokens !== undefined
    const wrote1h = usage.ephemeral_1h_input_tokens ?? 0
    const wrote5m = has5m ? (usage.ephemeral_5m_input_tokens ?? 0) : usage.cache_creation_input_tokens
    const didRead = usage.cache_read_input_tokens

    if (wrote1h + wrote5m + didRead === 0) return result

    const previous = await read($, last)
    // A write names its lifetime (the shorter when both); a pure read refreshes
    // the entry at the lifetime the last write was given.
    const ttl: CacheTtl = wrote5m > 0 ? '5m' : wrote1h > 0 ? '1h' : (previous?.ttl ?? '5m')
    const fresh: CacheHit = {
      at,
      ttl,
      model: usage.model,
      tokens: didRead + usage.cache_creation_input_tokens,
    }
    await update($, last, () => fresh)

    const price = priceOf(usage.model)
    if (price !== undefined) {
      const cost =
        (wrote5m * writeRate(price.input, '5m') +
          wrote1h * writeRate(price.input, '1h') +
          didRead * price.read) /
        1e6
      await update($, spent, total => total + cost)
    }

    // A request is when the values change, so show them now rather than wait for the timer.
    await refresh($)
    await schedule($)

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const now = await read($, tick)
    const hit = await read($, last)

    if (hit === null) {
      return (
        <Box>
          <Text dimColor>cache: no requests yet</Text>
        </Box>
      )
    }

    const state = stateOf(hit, now)

    return (
      <Box>
        <Text dimColor>cache </Text>
        <Text color={state.color} bold>
          {state.text}
        </Text>
        <Text dimColor>{detailOf(hit, await read($, spent))}</Text>
      </Box>
    )
  })
}
