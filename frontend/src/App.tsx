import { useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, useQueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import axios from 'axios'
import { Menu } from 'lucide-react'
import { ThemeProvider } from './contexts/ThemeContext'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { AuthGate } from './components/organisms/AuthGate'
import { Sidebar } from './components/organisms/Sidebar'
import { HubeLogo } from './components/atoms/HubeLogo'
import { DashboardPage } from './pages/Dashboard'
import { LauncherPage } from './pages/Launcher'
import { TasksPage } from './pages/Tasks'
import { CalendarPage } from './pages/Calendar'
import { NotesPage } from './pages/Notes'
import { ProjectsPage } from './pages/Projects'
import { ProjectDetailPage } from './pages/Projects/Detail'
import { AIPage } from './pages/AI'
import { SettingsPage } from './pages/Settings'
import { WishlistPage } from './pages/Wishlist'
import { NetworkPage } from './pages/Network'
import { DocsPage } from './pages/Docs'
import { RouteErrorBoundary } from './components/RouteErrorBoundary'
import { PwaUpdatePrompt } from './components/molecules/PwaUpdatePrompt'
import { OfflineIndicator } from './components/molecules/OfflineIndicator'
import { shouldRegisterServiceWorker } from './pwa/register'
import { APP_VERSION } from './pwa/version'
import {
  QUERY_CACHE_MAX_AGE,
  createQueryPersister,
  shouldDehydrateQuery,
} from './offline/queryPersist'
import { http } from './services/api'
import { idempotencyHeaders, isNetworkError } from './offline/net'
import { startReplayLoop, type ReplayResponse } from './offline/replay'
import { acknowledgeEntry } from './offline/useOfflineAction'
import type { QueueEntry } from './offline/queue'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'offlineFirst',
      gcTime: QUERY_CACHE_MAX_AGE,
    },
  },
})

const queryPersister = createQueryPersister()

// Replay resolves for every HTTP status and rejects only when the request
// never reached the server, which is what tells the replay loop to stop.
async function sendEntry(entry: QueueEntry): Promise<ReplayResponse> {
  try {
    const response = await http.request({
      method: entry.method,
      url: entry.url,
      data: entry.body,
      headers: idempotencyHeaders(entry.id, entry.baseUpdatedAt),
    })
    return { status: response.status, data: response.data }
  } catch (error) {
    if (isNetworkError(error)) throw error
    if (axios.isAxiosError(error) && error.response) {
      return { status: error.response.status, data: error.response.data }
    }
    throw error
  }
}

export default function App() {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: queryPersister,
        maxAge: QUERY_CACHE_MAX_AGE,
        buster: APP_VERSION,
        dehydrateOptions: { shouldDehydrateQuery },
      }}
    >
      <ThemeProvider>
        <AuthProvider>
          <AppContent />
        </AuthProvider>
      </ThemeProvider>
    </PersistQueryClientProvider>
  )
}

function AppContent() {
  const { isAuthenticated } = useAuth()
  const queryClient = useQueryClient()
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)

  // Replay only with a token: without one every request would 401 and the
  // loop would stop before draining anything.
  useEffect(() => {
    if (!isAuthenticated) return
    return startReplayLoop({
      send: sendEntry,
      onAck: (entry, response) => acknowledgeEntry(queryClient, entry, response),
    })
  }, [queryClient, isAuthenticated])

  // Unauthenticated users get only the token gate — no sidebar, no routes.
  if (!isAuthenticated) return <AuthGate />

  return (
    <BrowserRouter>
      <div className="flex h-dvh overflow-hidden bg-surface-base">
        <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
        <div className="flex flex-1 flex-col overflow-hidden">
          <OfflineIndicator />
          {/* Mobile top bar */}
          <div className="pt-safe flex items-center gap-3 px-4 py-3 border-b border-border md:hidden">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              className="p-3 -m-3 text-text-secondary hover:text-text-primary transition-colors"
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>
            <div className="flex items-center gap-2.5">
              <HubeLogo size={20} />
              <span className="text-lg font-semibold tracking-tight text-text-primary">hube</span>
            </div>
          </div>
          <main className="flex-1 overflow-y-auto overscroll-contain animate-fadeIn">
          <RouteErrorBoundary>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/launcher" element={<LauncherPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/ai" element={<AIPage />} />
            <Route path="/wishlist" element={<WishlistPage />} />
            <Route path="/network" element={<NetworkPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/docs" element={<DocsPage />} />
          </Routes>
          </RouteErrorBoundary>
          </main>
          {shouldRegisterServiceWorker() && <PwaUpdatePrompt />}
        </div>
      </div>
    </BrowserRouter>
  )
}
