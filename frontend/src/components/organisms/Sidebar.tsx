import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard,
  Grid3X3,
  ListChecks,
  Calendar,
  FileText,
  FolderKanban,
  Brain,
  Heart,
  Network,
  BookOpen,
  Settings,
  CloudUpload,
  LogOut,
} from 'lucide-react'
import { HubeLogo } from '../atoms/HubeLogo'
import { Badge } from '../atoms/Badge'
import { PendingChangesDrawer } from './PendingChangesDrawer'
import { useOfflineQueue } from '../../hooks/useOfflineQueue'
import { useAuth } from '../../contexts/AuthContext'
import type { LucideIcon } from 'lucide-react'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

const mainNav: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/launcher', label: 'Apps', icon: Grid3X3 },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/calendar', label: 'Calendar', icon: Calendar },
  { to: '/notes', label: 'Notes', icon: FileText },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/ai', label: 'IA', icon: Brain },
  { to: '/wishlist', label: 'Wishlist', icon: Heart },
  { to: '/network', label: 'Diagrams', icon: Network },
]

const bottomNav: NavItem[] = [
  { to: '/docs', label: 'Docs', icon: BookOpen },
  { to: '/settings', label: 'Settings', icon: Settings },
]

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all duration-150 ${
    isActive
      ? 'bg-(--color-accent) text-white font-medium shadow-sm'
      : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
  }`

interface SidebarProps {
  isOpen?: boolean
  onClose?: () => void
}

export function Sidebar({ isOpen = false, onClose }: SidebarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { entries, conflicts, pendingCount } = useOfflineQueue()
  const { user, logout } = useAuth()
  const failedCount = entries.filter(entry => entry.state === 'failed').length
  const waitingLabel = `${pendingCount} pending, ${conflicts.length} conflicts, ${failedCount} failed`

  function handleLogout() {
    onClose?.()
    void logout()
  }

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-56 shrink-0 bg-surface-base border-r border-border flex flex-col transition-transform duration-200 ease-out md:static md:z-auto md:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Safe-area spacer for mobile drawer (avoids status bar overlap) */}
        <div className="h-[env(safe-area-inset-top)] md:hidden" />

        {/* Logo header */}
        <div className="px-5 py-5 border-b border-border">
          <div className="flex items-center gap-2.5">
            <HubeLogo size={20} />
            <span className="text-lg font-semibold tracking-tight text-text-primary">hube</span>
          </div>
        </div>

        {/* Main navigation */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {mainNav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={navItemClass} onClick={onClose}>
              <Icon size={18} className="shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        {entries.length > 0 && (
          <div className="px-3 pb-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              title={waitingLabel}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
            >
              <CloudUpload size={18} className="shrink-0" />
              <span className="flex-1 text-left">Pending changes</span>
              <Badge
                label={String(entries.length)}
                variant={conflicts.length > 0 || failedCount > 0 ? 'danger' : 'warning'}
              />
            </button>
          </div>
        )}

        {/* Bottom navigation (collapse-ready wrapper) */}
        <div className="pb-safe px-3 py-3 border-t border-border space-y-0.5">
          {bottomNav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={navItemClass} onClick={onClose}>
              <Icon size={18} className="shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            onClick={handleLogout}
            title={user ? `Signed in as ${user.username}` : 'Sign out'}
            className="flex w-full items-center gap-3 px-3 py-2 rounded-lg text-sm text-text-secondary transition-all duration-150 hover:bg-surface-elevated hover:text-text-primary"
          >
            <LogOut size={18} className="shrink-0" />
            <span className="flex-1 truncate text-left">Sign out</span>
          </button>
          {user && (
            <p className="px-3 pt-1 text-[11px] text-text-muted truncate">{user.username}</p>
          )}
        </div>
      </aside>

      {drawerOpen && <PendingChangesDrawer open onClose={() => setDrawerOpen(false)} />}
    </>
  )
}
