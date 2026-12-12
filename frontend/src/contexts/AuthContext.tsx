import { createContext, useContext, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { http, TOKEN_KEY } from '../services/api'
import { idbStorage } from '../offline/storage'
import { PERSIST_KEY } from '../offline/queryPersist'
import { clearQueue } from '../offline/queue'

// AuthUser mirrors GET /auth/me. is_admin decides whether integration
// settings are visible; legacy marks the static HUBE_API_TOKEN credential.
export interface AuthUser {
  id: string
  username: string
  is_admin: boolean
  legacy?: boolean
}

interface AuthContextValue {
  token: string | null
  user: AuthUser | null
  isAuthenticated: boolean
  login: (token: string) => Promise<boolean>
  loginWithCredentials: (username: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

// eslint-disable-next-line react-refresh/only-export-components -- hook intentionally co-located with its provider
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState<AuthUser | null>(null)

  // Resolve who the stored token belongs to. Offline this fails silently:
  // the token still opens the app and user stays null (treated as a member).
  useEffect(() => {
    if (!token) return
    let cancelled = false
    http
      .get<AuthUser>('/auth/me')
      .then(r => {
        if (!cancelled) setUser(r.data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [token])

  // Validate the candidate token against a protected endpoint; only persist
  // it when the server accepts it so the gate can show an error otherwise.
  async function login(nextToken: string): Promise<boolean> {
    const trimmed = nextToken.trim()
    if (!trimmed) return false
    try {
      const { data } = await http.get<AuthUser>('/auth/me', {
        headers: { Authorization: `Bearer ${trimmed}` },
      })
      localStorage.setItem(TOKEN_KEY, trimmed)
      setToken(trimmed)
      setUser(data)
      return true
    } catch {
      return false
    }
  }

  // Username/password login. The server returns a session token, stored
  // exactly like the static one so the rest of the app is unchanged.
  async function loginWithCredentials(username: string, password: string): Promise<boolean> {
    const name = username.trim()
    if (!name || !password) return false
    try {
      const { data } = await http.post<{ token: string; user: AuthUser }>('/auth/login', {
        username: name,
        password,
      })
      localStorage.setItem(TOKEN_KEY, data.token)
      setToken(data.token)
      setUser(data.user)
      return true
    } catch {
      return false
    }
  }

  // Drop every cached API response and queued write on the way out: the
  // in-memory cache, the IndexedDB copy restored at startup and the offline
  // mutation queue. Otherwise the next user on the device would see or
  // replay the previous session's data.
  async function logout() {
    localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
    queryClient.clear()
    await idbStorage.removeItem(PERSIST_KEY)
    await clearQueue()
  }

  return (
    <AuthContext.Provider
      value={{ token, user, isAuthenticated: token !== null, login, loginWithCredentials, logout }}
    >
      {children}
    </AuthContext.Provider>
  )
}
