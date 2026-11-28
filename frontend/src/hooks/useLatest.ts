import { useCallback, useEffect, useRef } from 'react'

/**
 * Returns a stable getter for the latest value. Long-lived consumers (such as
 * the editor instance) can hold on to the getter while still observing prop
 * changes. The ref is synced in an effect rather than during render so the
 * React hooks lint rules stay satisfied.
 */
export function useLatest<T>(value: T): () => T {
  const ref = useRef(value)

  useEffect(() => {
    ref.current = value
  }, [value])

  return useCallback(() => ref.current, [])
}
