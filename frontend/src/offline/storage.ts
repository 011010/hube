export interface AsyncStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}

const DB_NAME = 'hube-offline'
const DB_VERSION = 1
const STORE_NAME = 'kv'

let databasePromise: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  if (!databasePromise) {
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch(error => {
      // A failed open (private mode, blocked upgrade) must not poison every
      // later call with the same rejected promise.
      databasePromise = null
      throw error
    })
  }

  return databasePromise
}

function runRequest<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    db =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, mode)
        const request = operation(transaction.objectStore(STORE_NAME))

        transaction.oncomplete = () => resolve(request.result)
        transaction.onerror = () => reject(transaction.error ?? request.error)
        transaction.onabort = () =>
          reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
      }),
  )
}

export const idbStorage: AsyncStorage = {
  async getItem(key) {
    const value = await runRequest<unknown>('readonly', store => store.get(key))
    return value == null ? null : String(value)
  },

  async setItem(key, value) {
    await runRequest('readwrite', store => store.put(value, key))
  },

  async removeItem(key) {
    await runRequest('readwrite', store => store.delete(key))
  },
}
