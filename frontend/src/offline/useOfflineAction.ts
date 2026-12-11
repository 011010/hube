import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from '@tanstack/react-query'
import { http } from '../services/api'
import { enqueueMutation, removeEntry, type QueueEntry } from './queue'
import { idempotencyHeaders, isNetworkError } from './net'
import type { ReplayResponse } from './replay'

export interface OfflineAction<V, R> {
  method: 'POST' | 'PUT' | 'DELETE'
  url: (v: V) => string
  body?: (v: V) => unknown
  /** Required for PUT/DELETE. POST generates one when omitted. */
  entityId?: (v: V) => string
  /** Every query key affected by the write: the list key first, then entity keys. */
  entityKeys: (v: V, entityId: string) => unknown[][]
  /** Single-entity cache key, seeded with the optimistic value when offline. */
  itemKey?: (v: V, entityId: string) => unknown[]
  /** Patches a list cache with an offline write (prepend, merge, or filter). */
  patchList?: (list: unknown[], v: V, entityId: string, optimistic: R) => unknown[]
  /** The value returned while the write waits in the queue. */
  optimistic: (v: V, entityId: string) => R
  baseUpdatedAt?: (v: V) => string | undefined
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEntity(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

function sameKey(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index])
}

function updatedAtOf(value: unknown): string | undefined {
  if (!isPlainObject(value)) return undefined
  const updatedAt = value.updated_at
  return typeof updatedAt === 'string' ? updatedAt : undefined
}

/**
 * The last server-known version of the entity: the item cache first, then any
 * list cache that contains an element with this id. Optimistic values carry no
 * `updated_at`, so a queued edit resolves this before seeding its optimistic
 * copy and never uses its own optimistic value as the next base.
 */
function cachedBaseUpdatedAt<V, R>(
  queryClient: QueryClient,
  action: OfflineAction<V, R>,
  v: V,
  entityId: string,
): string | undefined {
  const itemKey = action.itemKey?.(v, entityId)
  if (itemKey) {
    const fromItem = updatedAtOf(queryClient.getQueryData(itemKey))
    if (fromItem !== undefined) return fromItem
  }

  for (const key of action.entityKeys(v, entityId)) {
    if (itemKey && sameKey(key, itemKey)) continue
    for (const [, data] of queryClient.getQueriesData({ queryKey: key })) {
      if (!Array.isArray(data)) continue
      const match = data.find(item => isPlainObject(item) && item.id === entityId)
      const fromList = updatedAtOf(match)
      if (fromList !== undefined) return fromList
    }
  }

  return undefined
}

// POST bodies carry the client-generated id so the server stores the same id
// the optimistic entity (and its cache keys) already use. The backend accepts
// a client id, which also makes a replayed create deterministic.
function requestBody<V, R>(action: OfflineAction<V, R>, v: V, entityId: string): unknown {
  const body = action.body?.(v)
  if (action.method === 'POST' && isPlainObject(body)) return { ...body, id: entityId }
  return body
}

function seedCaches<V, R>(
  queryClient: QueryClient,
  action: OfflineAction<V, R>,
  v: V,
  entityId: string,
  optimistic: R,
): void {
  const itemKey = action.itemKey?.(v, entityId)
  if (itemKey) queryClient.setQueryData(itemKey, optimistic)
  if (!action.patchList) return

  for (const key of action.entityKeys(v, entityId)) {
    if (itemKey && sameKey(key, itemKey)) continue
    queryClient.setQueriesData({ queryKey: key }, data =>
      Array.isArray(data) ? action.patchList!(data, v, entityId, optimistic) : data,
    )
  }
}

/**
 * Wraps a mutation so it is attempted immediately and, when the network is
 * gone, persisted in the offline queue with an optimistic cache update. The
 * optimistic value is returned on a network error, so callers' `onSuccess`
 * keeps working; server errors still reject and never enqueue.
 */
export function useOfflineAction<V, R>(
  action: OfflineAction<V, R>,
): UseMutationResult<R, Error, V> {
  const queryClient = useQueryClient()

  const mutation = useMutation<R, Error, V>({
    // Attempt the request even when the browser reports itself offline: the
    // enqueue path lives in the network-error catch, and the default 'online'
    // mode would pause the mutation in memory (lost on reload) instead.
    networkMode: 'always',
    mutationFn: async v => {
      const entityId = action.entityId?.(v) ?? crypto.randomUUID()
      const id = crypto.randomUUID()
      const url = action.url(v)
      const body = requestBody(action, v, entityId)
      // Capture the server-known base before any optimistic seed: only data
      // that came from the server may become the next queued edit's base.
      const baseUpdatedAt =
        action.baseUpdatedAt?.(v) ??
        cachedBaseUpdatedAt(queryClient, action, v, entityId)

      try {
        const response = await http.request({
          method: action.method,
          url,
          data: body,
          headers: idempotencyHeaders(id, baseUpdatedAt),
        })
        await removeEntry(id)
        for (const key of action.entityKeys(v, entityId)) {
          void queryClient.invalidateQueries({ queryKey: key })
        }
        return response.data as R
      } catch (error) {
        if (!isNetworkError(error)) throw error

        const optimistic = action.optimistic(v, entityId)
        await enqueueMutation({
          id,
          method: action.method,
          url,
          body,
          entityId,
          entityKeys: action.entityKeys(v, entityId),
          baseUpdatedAt,
        })
        // Seed only after the queue write succeeded: a storage failure must
        // not leave the UI showing a change that was never saved.
        seedCaches(queryClient, action, v, entityId, optimistic)
        return optimistic
      }
    },
    onError: (error, v) => {
      // A network error is not an error here: mutationFn enqueued and resolved
      // with the optimistic value, so the only failures reaching this point
      // came from the server.
      if (isNetworkError(error)) return
      // POST has no caller-supplied id, so the item key cannot be rebuilt;
      // the list key (always first) still matches and refreshes the data.
      const entityId = action.entityId?.(v) ?? ''
      for (const key of action.entityKeys(v, entityId)) {
        void queryClient.invalidateQueries({ queryKey: key })
      }
    },
  })

  return mutation as UseMutationResult<R, Error, V>
}

/**
 * Applies a replayed entry's server response: the entity caches receive the
 * server copy and every key the entry touched is invalidated. The optimistic
 * list patch is replaced by a refetch only after the server has the write.
 */
export function acknowledgeEntry(
  queryClient: QueryClient,
  entry: QueueEntry,
  response: ReplayResponse,
): void {
  const [listKey, ...entityKeys] = entry.entityKeys

  if (isEntity(response.data)) {
    for (const key of entityKeys) queryClient.setQueryData(key, response.data)
  }

  if (listKey) void queryClient.invalidateQueries({ queryKey: listKey })
  for (const key of entityKeys) void queryClient.invalidateQueries({ queryKey: key })
}
