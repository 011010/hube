import { idbStorage } from './storage'

export const QUEUE_KEY = 'hube-offline-queue'

export interface QueueEntry {
  id: string
  createdAt: string
  method: 'POST' | 'PUT' | 'DELETE'
  url: string
  body?: unknown
  entityId: string
  entityKeys: unknown[][]
  baseUpdatedAt?: string
  attempts: number
  state: 'pending' | 'conflict' | 'failed'
  conflict?: unknown
  lastError?: string
}

export interface NewMutation {
  id?: string
  method: QueueEntry['method']
  url: string
  body?: unknown
  entityId: string
  entityKeys: unknown[][]
  baseUpdatedAt?: string
}

type QueueListener = (entries: QueueEntry[]) => void

const listeners = new Set<QueueListener>()

// Every read-modify-write of the persisted queue runs through this chain, so
// two concurrent callers can never interleave and lose an entry. A rejected
// operation must not poison the chain for the next caller.
let chain: Promise<unknown> = Promise.resolve()

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = chain.then(operation, operation)
  chain = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

async function readQueue(): Promise<QueueEntry[]> {
  const raw = await idbStorage.getItem(QUEUE_KEY)
  return raw ? (JSON.parse(raw) as QueueEntry[]) : []
}

function notify(entries: QueueEntry[]): void {
  for (const listener of listeners) listener(entries)
}

async function writeQueue(entries: QueueEntry[]): Promise<void> {
  await idbStorage.setItem(QUEUE_KEY, JSON.stringify(entries))
  notify(entries)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeBody(existing: unknown, incoming: unknown): unknown {
  if (isPlainObject(existing) && isPlainObject(incoming)) {
    return { ...existing, ...incoming }
  }
  return incoming
}

function earliest(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return a <= b ? a : b
}

/**
 * Appends a mutation to the persisted queue, coalescing it with the entity's
 * never-attempted entries. Returns the entry that now represents the mutation:
 * the merged entry when it coalesced, otherwise the appended one. A DELETE that
 * supersedes a never-attempted POST is not persisted at all (the server never
 * saw the entity), so its returned entry is intent only.
 */
export function enqueueMutation(mutation: NewMutation): Promise<QueueEntry> {
  const entry: QueueEntry = {
    id: mutation.id ?? crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    method: mutation.method,
    url: mutation.url,
    body: mutation.body,
    entityId: mutation.entityId,
    entityKeys: mutation.entityKeys,
    baseUpdatedAt: mutation.baseUpdatedAt,
    attempts: 0,
    state: 'pending',
  }

  return serialize(async () => {
    const entries = await readQueue()
    const isPendingForEntity = (candidate: QueueEntry) =>
      candidate.entityId === entry.entityId && candidate.attempts === 0

    if (entry.method === 'DELETE') {
      const hasPendingPost = entries.some(
        candidate => isPendingForEntity(candidate) && candidate.method === 'POST',
      )
      // A pending PUT is pointless once the entity is deleted: drop it too.
      const remaining = entries.filter(candidate => !isPendingForEntity(candidate))

      if (hasPendingPost) {
        // The POST never reached the server, so the entity never existed there.
        await writeQueue(remaining)
        return entry
      }

      await writeQueue([...remaining, entry])
      return entry
    }

    if (entry.method === 'PUT') {
      const pendingPutIndex = entries.findLastIndex(
        candidate => isPendingForEntity(candidate) && candidate.method === 'PUT',
      )
      if (pendingPutIndex !== -1) {
        const existing = entries[pendingPutIndex]
        // CRUD updates send partial bodies (e.g. a kanban move sends only
        // {status}), so replacing the body would drop the earlier edit.
        const merged: QueueEntry = {
          ...existing,
          body: mergeBody(existing.body, entry.body),
          baseUpdatedAt: earliest(existing.baseUpdatedAt, entry.baseUpdatedAt),
        }
        entries[pendingPutIndex] = merged
        await writeQueue(entries)
        return merged
      }

      const pendingPostIndex = entries.findLastIndex(
        candidate => isPendingForEntity(candidate) && candidate.method === 'POST',
      )
      if (pendingPostIndex !== -1) {
        const existing = entries[pendingPostIndex]
        const merged: QueueEntry = {
          ...existing,
          body: mergeBody(existing.body, entry.body),
        }
        entries[pendingPostIndex] = merged
        await writeQueue(entries)
        return merged
      }
    }

    entries.push(entry)
    await writeQueue(entries)
    return entry
  })
}

export function getQueue(): Promise<QueueEntry[]> {
  return serialize(readQueue)
}

// clearQueue drops every queued mutation. It runs on logout: the next user on
// the device must not replay the previous user's writes.
export function clearQueue(): Promise<void> {
  return serialize(async () => {
    await writeQueue([])
  })
}

export function updateEntry(id: string, patch: Partial<QueueEntry>): Promise<void> {
  return serialize(async () => {
    const entries = await readQueue()
    const index = entries.findIndex(candidate => candidate.id === id)
    if (index === -1) return

    entries[index] = { ...entries[index], ...patch }
    await writeQueue(entries)
  })
}

export function removeEntry(id: string): Promise<void> {
  return serialize(async () => {
    const entries = await readQueue()
    const remaining = entries.filter(candidate => candidate.id !== id)
    if (remaining.length === entries.length) return

    await writeQueue(remaining)
  })
}

/**
 * Re-queues an entry under a fresh idempotency key. The server may have stored
 * the previous attempt's response under the old key (a 409 conflict or an
 * error), so a user-initiated retry must not replay it. The mutation payload is
 * kept; only the key, age, attempt count, and failure markers are reset.
 */
export function rekeyEntry(id: string, patch: Partial<QueueEntry> = {}): Promise<void> {
  return updateEntry(id, {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    attempts: 0,
    state: 'pending',
    conflict: undefined,
    lastError: undefined,
    ...patch,
  })
}

export function subscribeQueue(listener: QueueListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
