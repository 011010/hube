import { useEffect, useState } from 'react'
import axios from 'axios'

/**
 * A request that never reached the server rejects without a response: a
 * dropped connection, a timeout, or a request short-circuited while offline.
 * HTTP errors always carry a response, so they are not network errors.
 */
export function isNetworkError(err: unknown): boolean {
  return axios.isAxiosError(err) && !err.response
}

export function idempotencyHeaders(key: string, baseUpdatedAt?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Idempotency-Key': key }
  if (baseUpdatedAt !== undefined) headers['X-Expected-Updated-At'] = baseUpdatedAt
  return headers
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  return isOnline
}
