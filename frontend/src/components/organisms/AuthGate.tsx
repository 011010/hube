import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { http } from '../../services/api'
import { HubeLogo } from '../atoms/HubeLogo'
import { Input } from '../atoms/Input'
import { Button } from '../atoms/Button'

type Mode = 'credentials' | 'token'

// AuthStatus mirrors GET /auth/status (public).
interface AuthStatus {
  has_users: boolean
  registration_open: boolean
}

export function AuthGate() {
  const { login, loginWithCredentials, register } = useAuth()
  const [mode, setMode] = useState<Mode>('credentials')
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Ask the server whether creating an account is even possible, so the gate
  // does not offer "create the first account" on a hub that already has one.
  useEffect(() => {
    let cancelled = false
    http
      .get<AuthStatus>('/auth/status')
      .then(r => {
        if (!cancelled) setStatus(r.data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading) return
    setLoading(true)
    setError(null)
    if (mode === 'token') {
      const ok = await login(token)
      setLoading(false)
      if (!ok) setError('Invalid token or server unreachable')
      return
    }
    const outcome = await loginWithCredentials(username, password)
    setLoading(false)
    if (outcome === 'invalid') setError('Incorrect username or password')
    else if (outcome === 'unreachable') setError('Server unreachable, try again')
  }

  async function handleRegister() {
    if (loading) return
    setLoading(true)
    setError(null)
    const outcome = await register(username, password)
    setLoading(false)
    switch (outcome) {
      case 'closed':
        setError('This hub already has an account. Sign in instead.')
        break
      case 'invalid':
        setError('Username and a password of at least 8 characters are required')
        break
      case 'unreachable':
        setError('Server unreachable, try again')
        break
    }
  }

  const canRegister = status?.registration_open === true
  const hasUsers = status?.has_users === true

  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-base px-4">
      <div className="w-full max-w-sm bg-surface-elevated border border-border rounded-2xl p-8">
        <div className="flex flex-col items-center mb-8">
          <HubeLogo size={40} />
          <h1 className="text-xl font-semibold tracking-tight text-text-primary mt-4">hube</h1>
          <p className="text-sm text-text-muted mt-1 text-center">
            {mode === 'credentials'
              ? canRegister
                ? 'Create the first account'
                : 'Sign in to your hub'
              : 'Enter your access token to continue'}
          </p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'credentials' ? (
            <>
              <Input
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Username"
                autoComplete="username"
                autoFocus
              />
              <Input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Password"
                autoComplete="current-password"
                error={error ?? undefined}
              />
            </>
          ) : (
            <Input
              type="password"
              value={token}
              onChange={e => setToken(e.target.value)}
              placeholder="Access token"
              autoFocus
              error={error ?? undefined}
            />
          )}
          <Button
            type="submit"
            disabled={
              loading ||
              (mode === 'credentials' ? !username.trim() || !password : !token.trim())
            }
            className="w-full justify-center"
          >
            {loading ? 'Verifying…' : 'Sign in'}
          </Button>
          {mode === 'credentials' && canRegister && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleRegister}
              disabled={loading || !username.trim() || !password}
              className="w-full justify-center"
            >
              {hasUsers ? 'Create account' : 'Create the first account'}
            </Button>
          )}
        </form>
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'credentials' ? 'token' : 'credentials')
            setError(null)
          }}
          className="mt-6 w-full text-center text-xs text-text-muted hover:text-text-secondary transition-colors"
        >
          {mode === 'credentials' ? 'Use an access token instead' : 'Sign in with username and password'}
        </button>
      </div>
    </div>
  )
}
