import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { http, TOKEN_KEY } from '../../services/api'
import { HubeLogo } from '../atoms/HubeLogo'
import { Input } from '../atoms/Input'
import { Button } from '../atoms/Button'

type Mode = 'credentials' | 'token'

export function AuthGate() {
  const { login, loginWithCredentials } = useAuth()
  const [mode, setMode] = useState<Mode>('credentials')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading) return
    setLoading(true)
    setError(null)
    // Submitting over an empty username is how the very first boot creates
    // the admin account, so registration lives on the same form.
    const ok =
      mode === 'credentials'
        ? await loginWithCredentials(username, password)
        : await login(token)
    setLoading(false)
    if (!ok) {
      setError(
        mode === 'credentials'
          ? 'Invalid credentials or server unreachable'
          : 'Invalid token or server unreachable',
      )
    }
  }

  async function handleRegister() {
    if (!username.trim() || !password || loading) return
    setLoading(true)
    setError(null)
    try {
      const { data } = await http.post<{ token: string }>('/auth/register', {
        username: username.trim(),
        password,
      })
      localStorage.setItem(TOKEN_KEY, data.token)
      window.location.reload()
    } catch {
      setError('Registration failed: the hub may already have an account')
      setLoading(false)
    }
  }

  return (
    <div className="flex h-screen items-center justify-center bg-surface-base px-4">
      <div className="w-full max-w-sm bg-surface-elevated border border-border rounded-2xl p-8">
        <div className="flex flex-col items-center mb-8">
          <HubeLogo size={40} />
          <h1 className="text-xl font-semibold tracking-tight text-text-primary mt-4">hube</h1>
          <p className="text-sm text-text-muted mt-1 text-center">
            {mode === 'credentials' ? 'Sign in to your hub' : 'Enter your access token to continue'}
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
          {mode === 'credentials' && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleRegister}
              disabled={loading || !username.trim() || !password}
              className="w-full justify-center"
            >
              Create the first account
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
