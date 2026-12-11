import { useState } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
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
import { ErrorBoundary } from './components/ErrorBoundary'
import { PwaUpdatePrompt } from './components/molecules/PwaUpdatePrompt'
import { OfflineIndicator } from './components/molecules/OfflineIndicator'
import { shouldRegisterServiceWorker } from './pwa/register'
import { APP_VERSION } from './pwa/version'
import {
  QUERY_CACHE_MAX_AGE,
  createQueryPersister,
  shouldDehydrateQuery,
} from './offline/queryPersist'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'offlineFirst',
      gcTime: QUERY_CACHE_MAX_AGE,
    },
  },
})

const queryPersister = createQueryPersister()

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
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)

  // Unauthenticated users get only the token gate — no sidebar, no routes.
  if (!isAuthenticated) return <AuthGate />

  return (
    <BrowserRouter>
      <div className="flex h-screen overflow-hidden bg-surface-base">
        <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
        <div className="flex flex-1 flex-col overflow-hidden">
          <OfflineIndicator />
          {/* Mobile top bar */}
          <div className="pt-safe flex items-center gap-3 px-4 py-3 border-b border-border md:hidden">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              className="text-text-secondary hover:text-text-primary transition-colors"
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>
            <div className="flex items-center gap-2.5">
              <HubeLogo size={20} />
              <span className="text-lg font-semibold tracking-tight text-text-primary">hube</span>
            </div>
          </div>
          <main className="flex-1 overflow-y-auto animate-fadeIn">
          <ErrorBoundary>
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
          </ErrorBoundary>
          </main>
          {shouldRegisterServiceWorker() && <PwaUpdatePrompt />}
        </div>
      </div>
    </BrowserRouter>
  )
}
