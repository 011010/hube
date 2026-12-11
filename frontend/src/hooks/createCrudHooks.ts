import { useQuery } from '@tanstack/react-query'
import { useOfflineAction } from '../offline/useOfflineAction'

export interface CrudApi<T, TCreate, TUpdate> {
  list: () => Promise<T[]>
  create: (data: TCreate) => Promise<T>
  update: (id: string, data: TUpdate) => Promise<T>
  delete: (id: string) => Promise<unknown>
}

export interface CrudHooksOptions {
  /** Extra query key to invalidate on update, e.g. a single-item cache entry. */
  itemQueryKey?: (id: string) => unknown[]
}

function hasId(value: unknown): value is { id: string } {
  return typeof value === 'object' && value !== null && 'id' in value
}

// A prefix patch reaches every cache under the list key (search results,
// semantic results, titles...). Only arrays of entities are safe to reshape.
function isEntityList(list: unknown[]): list is { id: string }[] {
  return list.every(hasId)
}

function updatedAt(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const value = (data as { updated_at?: unknown }).updated_at
  return typeof value === 'string' ? value : undefined
}

/**
 * Factory for the common list/create/update/delete shape shared by most
 * resource hooks (tasks, events, wishlist, diagrams, notes, projects).
 * Resources with extra list params or single-item fetches keep those
 * hand-written and only reuse the create/update/delete hooks from here.
 *
 * Writes go through `useOfflineAction`: attempted immediately, queued with an
 * optimistic cache update when the network is gone.
 */
export function createCrudHooks<T extends { id: string }, TCreate, TUpdate>(
  queryKey: string,
  api: CrudApi<T, TCreate, TUpdate>,
  options: CrudHooksOptions = {},
) {
  const listKey = [queryKey]
  const itemQueryKey = options.itemQueryKey
  const entityKeys = (entityId: string) =>
    itemQueryKey ? [listKey, itemQueryKey(entityId)] : [listKey]

  function useList() {
    return useQuery<T[]>({ queryKey: listKey, queryFn: api.list })
  }

  function useCreate() {
    return useOfflineAction<TCreate, T>({
      method: 'POST',
      url: () => `/${queryKey}`,
      body: data => data,
      entityKeys: (_data, entityId) => entityKeys(entityId),
      itemKey: itemQueryKey ? (_data, entityId) => itemQueryKey(entityId) : undefined,
      optimistic: (data, entityId) => ({ ...(data as object), id: entityId }) as T,
      patchList: (list, _data, entityId, optimistic) =>
        !isEntityList(list)
          ? list
          : list.some(item => item.id === entityId)
            ? list.map(item => (item.id === entityId ? optimistic : item))
            : [optimistic, ...list],
    })
  }

  function useUpdate() {
    return useOfflineAction<{ id: string; data: TUpdate }, T>({
      method: 'PUT',
      url: v => `/${queryKey}/${v.id}`,
      body: v => v.data,
      entityId: v => v.id,
      entityKeys: (_v, entityId) => entityKeys(entityId),
      itemKey: itemQueryKey ? (_v, entityId) => itemQueryKey(entityId) : undefined,
      baseUpdatedAt: v => updatedAt(v.data),
      optimistic: (v, entityId) => ({ id: entityId, ...(v.data as object) }) as T,
      patchList: (list, _v, entityId, optimistic) =>
        !isEntityList(list)
          ? list
          : list.map(item => (item.id === entityId ? { ...item, ...(optimistic as object) } : item)),
    })
  }

  function useDelete() {
    return useOfflineAction<string, unknown>({
      method: 'DELETE',
      url: id => `/${queryKey}/${id}`,
      entityId: id => id,
      entityKeys: (_id, entityId) => entityKeys(entityId),
      itemKey: itemQueryKey ? (_id, entityId) => itemQueryKey(entityId) : undefined,
      optimistic: () => undefined,
      patchList: (list, _id, entityId) =>
        !isEntityList(list) ? list : list.filter(item => item.id !== entityId),
    })
  }

  return { useList, useCreate, useUpdate, useDelete }
}
