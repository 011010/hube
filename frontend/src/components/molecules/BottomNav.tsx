import { NavLink } from 'react-router-dom'
import { LayoutDashboard, ListChecks, FileText, Calendar, Menu } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface BottomNavProps {
  // Opens the full drawer (projects, AI, wishlist, diagrams, docs, settings,
  // sign out) for everything that does not deserve a primary slot.
  onMore: () => void
  // Whether that drawer is currently open, so More can report its state.
  isMoreOpen?: boolean
}

const items: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Home', icon: LayoutDashboard },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/notes', label: 'Notes', icon: FileText },
  { to: '/calendar', label: 'Calendar', icon: Calendar },
]

const itemClass = ({ isActive }: { isActive: boolean }) =>
  `flex flex-1 flex-col items-center justify-center gap-1 py-2 text-[11px] transition-colors ${
    isActive ? 'text-(--color-accent-hover) font-medium' : 'text-text-secondary hover:text-text-primary'
  }`

// BottomNav is the mobile primary navigation. It sits in the app's flex
// column (not floating over content), so pages keep their full height and
// nothing is hidden behind it. Desktop uses the sidebar instead.
export function BottomNav({ onMore, isMoreOpen = false }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary"
      className="pb-safe shrink-0 border-t border-border bg-surface-base md:hidden"
    >
      <div className="flex items-stretch">
        {items.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={itemClass}>
            <Icon size={20} />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          onClick={onMore}
          aria-expanded={isMoreOpen}
          aria-haspopup="dialog"
          className={itemClass({ isActive: false })}
        >
          <Menu size={20} />
          <span>More</span>
        </button>
      </div>
    </nav>
  )
}
