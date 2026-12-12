import { isNetworkError } from './net'
import { getQueue, removeEntry, subscribeQueue, updateEntry, type QueueEntry } from './queue'

export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const REPLAY_LOCK = 'hube-offline-replay'

export interface ReplayResponse {
  status: number
  data?: unknown
}

export interface ReplayDeps {
  send: (entry: QueueEntry) => Promise<ReplayResponse>
  onAck: (entry: QueueEntry, response: ReplayResponse) => void
  now?: () => Date
}

export interface ReplayResult {
  drained: boolean
  stoppedBy?: 'network' | 'conflict'
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300
}

function isDeleteSuccess(entry: QueueEntry, status: number): boolean {
  return entry.method === 'DELETE' && (status === 404 || status === 409)
}

function errorMessage(status: number, data: unknown): string {
  if (typeof data === 'object' && data !== null) {
    const error = (data as { error?: unknown }).error
    if (typeof error === 'string') return error
  }
  return `HTTP ${status}`
}

function isInProgress(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  return (data as { error?: unknown }).error === 'in progress'
}

function conflictPayload(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) return undefined
  return (data as { current?: unknown }).current
}

function updatedAt(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const value = (data as { updated_at?: unknown }).updated_at
  return typeof value === 'string' ? value : undefined
}

function isStale(entry: QueueEntry, now: Date): boolean {
  return now.getTime() - Date.parse(entry.createdAt) > STALE_AFTER_MS
}

/**
 * Drains the persisted queue in order. Stops on a network error, a 401, an
 * in-progress reservation, or a conflict; conflicts only block later entries of
 * the same entity. Every other failure is recorded on the entry and replay
 * continues.
 */
export async function replayQueue(deps: ReplayDeps): Promise<ReplayResult> {
  const now = deps.now?.() ?? new Date()
  const entries = await getQueue()
  const blocked = new Set<string>()
  let stoppedBy: ReplayResult['stoppedBy']
  let halted = false

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    if (entry.state !== 'pending') continue

    if (isStale(entry, now)) {
      await updateEntry(entry.id, { state: 'failed', lastError: 'stale change' })
      continue
    }
    if (blocked.has(entry.entityId)) continue

    // Persist the attempt first: a crash mid-request must not lose the count.
    await updateEntry(entry.id, { attempts: entry.attempts + 1 })

    let response: ReplayResponse
    try {
      response = await deps.send(entry)
    } catch (error) {
      if (isNetworkError(error)) {
        stoppedBy = 'network'
        break
      }
      await updateEntry(entry.id, {
        state: 'failed',
        lastError: error instanceof Error ? error.message : String(error),
      })
      continue
    }

    const { status, data } = response

    if (status === 409 && isInProgress(data)) {
      // The idempotency reservation is still open: retry on the next trigger.
      // This wins over the DELETE success rule for every method.
      halted = true
      break
    }

    if (isSuccess(status) || isDeleteSuccess(entry, status)) {
      deps.onAck(entry, response)
      await removeEntry(entry.id)

      const nextUpdatedAt = updatedAt(data)
      if (nextUpdatedAt !== undefined) {
        const next = entries
          .slice(index + 1)
          .find(candidate => candidate.entityId === entry.entityId && candidate.state === 'pending')
        if (next) await updateEntry(next.id, { baseUpdatedAt: nextUpdatedAt })
      }
      continue
    }

    if (status === 401) {
      halted = true
      break
    }

    if (status === 409) {
      await updateEntry(entry.id, { state: 'conflict', conflict: conflictPayload(data) })
      blocked.add(entry.entityId)
      stoppedBy = 'conflict'
      continue
    }

    await updateEntry(entry.id, { state: 'failed', lastError: errorMessage(status, data) })
  }

  if (stoppedBy !== undefined) return { drained: false, stoppedBy }
  return { drained: !halted }
}

// One replay per tab. `navigator.locks` additionally serializes across tabs
// when the platform provides it.
let activeReplay: Promise<unknown> | null = null

function runReplay(deps: ReplayDeps): Promise<unknown> {
  if (activeReplay) return activeReplay

  const run = () => replayQueue(deps)
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  const replay = locks ? locks.request(REPLAY_LOCK, run) : run()

  activeReplay = replay
    .catch(() => undefined)
    .finally(() => {
      activeReplay = null
    })
  return activeReplay
}

/**
 * Replays on startup, when the browser comes back online, and whenever the
 * queue changes. Returns a stop function. Overlapping triggers share the same
 * in-flight replay instead of draining the queue twice.
 */
export function startReplayLoop(deps: ReplayDeps): () => void {
  const trigger = () => {
    void runReplay(deps)
  }

  const unsubscribe = subscribeQueue(trigger)
  const hasWindow = typeof window !== 'undefined'
  if (hasWindow) window.addEventListener('online', trigger)

  trigger()

  return () => {
    unsubscribe()
    if (hasWindow) window.removeEventListener('online', trigger)
  }
}
