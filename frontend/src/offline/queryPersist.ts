import type { Query } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Persister } from '@tanstack/react-query-persist-client'
import { idbStorage, type AsyncStorage } from './storage'

export const QUERY_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000
export const PERSIST_KEY = 'hube-query-cache'

/**
 * Only successful queries are worth restoring: pending queries have no data
 * and error queries would come back as stale failures instead of refetching.
 *
 * The persister serializes the dehydrated cache only, never `localStorage`, so
 * the bearer token stored there is not written to IndexedDB.
 */
export function shouldDehydrateQuery(query: Query): boolean {
  return query.state.status === 'success'
}

type StorageFailureListener = (error: unknown) => void

const storageFailureListeners = new Set<StorageFailureListener>()
let lastStorageFailure: unknown

function reportStorageFailure(operation: string, error: unknown): void {
  console.error(`offline storage: ${operation} failed`, error)
  lastStorageFailure = error
  for (const listener of storageFailureListeners) listener(error)
}

/**
 * Subscribes to persisted-cache storage failures. A listener added after a
 * failure is notified immediately, so the indicator can mount late and still
 * show the current state.
 */
export function subscribeStorageFailure(listener: StorageFailureListener): () => void {
  storageFailureListeners.add(listener)
  if (lastStorageFailure !== undefined) listener(lastStorageFailure)
  return () => {
    storageFailureListeners.delete(listener)
  }
}

async function guarded<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    reportStorageFailure(operation, error)
    throw error
  }
}

/**
 * The persister's storage, wrapped so a failed read or write is logged and
 * surfaced instead of silently leaving the app with an empty cache offline.
 */
export const queryCacheStorage: AsyncStorage = {
  getItem: key => guarded('read', () => idbStorage.getItem(key)),
  setItem: (key, value) => guarded('write', () => idbStorage.setItem(key, value)),
  removeItem: key => guarded('remove', () => idbStorage.removeItem(key)),
}

export function createQueryPersister(): Persister {
  return createAsyncStoragePersister({
    storage: queryCacheStorage,
    key: PERSIST_KEY,
    throttleTime: 1000,
  })
}
