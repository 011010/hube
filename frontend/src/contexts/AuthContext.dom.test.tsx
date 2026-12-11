// @vitest-environment jsdom

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './AuthContext'
import { TOKEN_KEY } from '../services/api'
import { idbStorage } from '../offline/storage'
import { PERSIST_KEY } from '../offline/queryPersist'

// React 19's `act` refuses to run without this flag in a test environment.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// This jsdom build does not expose localStorage, so back it with a plain map.
const localValues = new Map<string, string>()
const memoryLocalStorage = {
  getItem: (key: string) => localValues.get(key) ?? null,
  setItem: (key: string, value: string) => {
    localValues.set(key, String(value))
  },
  removeItem: (key: string) => {
    localValues.delete(key)
  },
  clear: () => localValues.clear(),
}

let container: HTMLDivElement
let root: Root
const logoutRef: { current: (() => Promise<void>) | null } = { current: null }

function Probe() {
  const { logout } = useAuth()
  useEffect(() => {
    logoutRef.current = logout
  }, [logout])
  return null
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryLocalStorage)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  localValues.clear()
  vi.unstubAllGlobals()
  logoutRef.current = null
})

async function renderAuth(queryClient: QueryClient) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </QueryClientProvider>,
    )
  })
}

describe('AuthProvider logout', () => {
  it('clears the in-memory and persisted query cache', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(['notes'], [{ id: 1, title: 'Private note' }])
    await idbStorage.setItem(PERSIST_KEY, JSON.stringify({ clientState: {} }))
    localStorage.setItem(TOKEN_KEY, 'secret-token')

    await renderAuth(queryClient)
    await act(async () => {
      await logoutRef.current?.()
    })

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(await idbStorage.getItem(PERSIST_KEY)).toBeNull()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
  })
})
