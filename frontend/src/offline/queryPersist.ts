import type { Query } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Persister } from '@tanstack/react-query-persist-client'
import { idbStorage } from './storage'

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

export function createQueryPersister(): Persister {
  return createAsyncStoragePersister({
    storage: idbStorage,
    key: PERSIST_KEY,
    throttleTime: 1000,
  })
}
