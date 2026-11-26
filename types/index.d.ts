export type CacheTtl = '5m' | '1h'

/** The last main-thread request that read or wrote the prompt cache. */
export type CacheHit = {
  /** When the request was sent, ms since the epoch: the cache lifetime counts from here. */
  at: number
  ttl: CacheTtl
  model: string
  /** Tokens held in the cache after it: what it read plus what it wrote. */
  tokens: number
}

declare module 'claude-code' {
  interface PluginState {
    'cache-clock': {
      last: Shaped<CacheHit | null>
      /** Estimated USD the main conversation has spent on cache reads and writes this session. */
      spentUsd: number
      /** The time of the last refresh, ms since the epoch; a write redraws the row. */
      tick: number
    }
  }
}
