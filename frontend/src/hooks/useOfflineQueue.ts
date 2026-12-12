import { useEffect, useState } from 'react'
import { getQueue, subscribeQueue, type QueueEntry } from '../offline/queue'

export interface OfflineQueue {
  entries: QueueEntry[]
  conflicts: QueueEntry[]
  pendingCount: number
}

/**
 * Live view of the persisted offline queue. Subscribes before the initial read
 * so a write racing the load is never overwritten by a stale snapshot.
 */
export function useOfflineQueue(): OfflineQueue {
  const [entries, setEntries] = useState<QueueEntry[]>([])

  useEffect(() => {
    let active = true
    let notified = false

    const unsubscribe = subscribeQueue(next => {
      notified = true
      setEntries(next)
    })

    void getQueue()
      .then(initial => {
        if (active && !notified) setEntries(initial)
      })
      .catch(error => {
        console.error('offline queue: initial read failed', error)
      })

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  return {
    entries,
    conflicts: entries.filter(entry => entry.state === 'conflict'),
    pendingCount: entries.filter(entry => entry.state === 'pending').length,
  }
}
