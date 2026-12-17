import { createClient } from '@supabase/supabase-js'
import { QueryClient, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import { useEffect } from 'react'
import { applyChange, REFETCH, SKIP, type DbChange, type Live } from './live'
import type { EngineStatus, Job } from './types'
import { toast } from './toast'

export const configured = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)

export const sb = createClient(
  import.meta.env.VITE_SUPABASE_URL || 'http://localhost:54321',
  import.meta.env.VITE_SUPABASE_ANON_KEY || 'missing',
)

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
})

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>

/** Unwrap a Supabase call: returns the data, throws on error. */
export async function unwrap<T>(call: Result<T>): Promise<T> {
  const { data, error } = await call
  if (error) throw new Error(error.message)
  return data as T
}

/** Run a write. Shows the error as a toast and returns undefined when it fails. */
export async function run<T>(call: Result<T>): Promise<T | undefined> {
  try {
    return await unwrap(call)
  } catch (e) {
    toast((e as Error).message)
    return undefined
  }
}

/**
 * Read from the database and stay live.
 * The first key element names the tables this query depends on, joined with "+",
 * e.g. ['conversations+contacts', filter]. Any change to those tables refreshes the query, or patches it in place
 * when the query passes `meta: { live }` (see live.ts).
 */
export function useQ<T>(
  key: [string, ...unknown[]],
  fn: () => Result<T>,
  options?: Omit<UseQueryOptions<T, Error, T, [string, ...unknown[]]>, 'queryKey' | 'queryFn'>,
) {
  return useQuery({ queryKey: key, queryFn: () => unwrap(fn()), ...options })
}

/**
 * One realtime subscription for the whole app. Each change is applied to what is already loaded: queries that opt in
 * (`meta: { live }`, see live.ts) are patched in place, the rest reload, a burst of changes folded into one reload.
 */
export function useLiveSync(enabled: boolean) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const stale = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      const hashes = new Set(stale)
      stale.clear()
      timer = undefined
      qc.invalidateQueries({ predicate: (q) => hashes.has(q.queryHash) })
    }
    const channel = sb
      .channel('db')
      .on('postgres_changes', { event: '*', schema: 'public' }, (change) => {
        for (const query of qc.getQueryCache().getAll()) {
          const outcome = applyChange(query.queryKey, query.state.data, query.meta?.live as Live | undefined, change as unknown as DbChange)
          if (outcome === SKIP) continue
          if (outcome === REFETCH) {
            stale.add(query.queryHash)
            timer ??= setTimeout(flush, 120)
          } else {
            qc.setQueryData(query.queryKey, outcome.data)
          }
        }
      })
      .subscribe()
    return () => {
      clearTimeout(timer)
      sb.removeChannel(channel)
    }
  }, [enabled, qc])
}

/** Hand a task to the engine and wait for the outcome. */
export async function runJob<R = unknown>(type: string, payload: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<R> {
  const job = await unwrap<Job<R>>(sb.from('jobs').insert({ type, payload }).select().single())
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200))
    const row = await unwrap<Job<R>>(sb.from('jobs').select().eq('id', job.id).single())
    if (row.status === 'done') return row.result as R
    if (row.status === 'failed') throw new Error(row.error || 'Failed')
  }
  throw new Error('The engine did not respond. Is it running?')
}

/** Fire-and-forget version: the result shows up in the data on its own. */
export function queueJob(type: string, payload: Record<string, unknown> = {}) {
  return run(sb.from('jobs').insert({ type, payload }))
}

export function useEngine() {
  const { data } = useQ<EngineStatus | null>(['engine_status'], () => sb.from('engine_status').select().eq('id', 'main').maybeSingle(), {
    refetchInterval: 30_000,
  })
  const online = Boolean(data && Date.now() - new Date(data.heartbeat_at).getTime() < 60_000)
  return { engine: data ?? null, online }
}
