import { Link } from 'react-router-dom'
import { ArrowUpRight, ListChecks } from 'lucide-react'
import { useTasks } from '../../hooks/useTasks'
import { safeHref } from '../../utils/url'
import { useApps } from '../../hooks/useApps'
import { Badge } from '../../components/atoms/Badge'
import { Button } from '../../components/atoms/Button'
import { FinanceWidgets } from '../../components/organisms/FinanceWidgets'
import { CardTrackerWidget } from '../../components/organisms/CardTrackerWidget'
import { Card } from '../../components/molecules/Card'
import { EmptyState } from '../../components/molecules/EmptyState'
import { PageHeader } from '../../components/molecules/PageHeader'
import { ErrorState } from '../../components/molecules/ErrorState'
import type { Task } from '../../types'

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function isOverdue(task: Task) {
  return !!task.due_date && task.due_date.slice(0, 10) < localDay()
}

function byUrgency(a: Task, b: Task) {
  const ad = a.due_date ?? '9999'
  const bd = b.due_date ?? '9999'
  if (ad !== bd) return ad < bd ? -1 : 1
  return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
}

function dueLabel(task: Task) {
  if (!task.due_date) return null
  // A bare day ("YYYY-MM-DD") must be built as a local date: `new Date()`
  // would read it as UTC midnight and show the previous day west of UTC.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(task.due_date)
  if (!m) return task.due_date.slice(0, 10)
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

function TaskListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {[0, 1, 2].map(i => (
        <div key={i} className="h-11 rounded-xl bg-surface-elevated border border-border animate-pulse" />
      ))}
    </div>
  )
}

export function DashboardPage() {
  const tasksQuery = useTasks()
  const appsQuery = useApps()
  const tasks = tasksQuery.data ?? []
  const apps = appsQuery.data ?? []

  const pending = tasks.filter(t => t.status !== 'done').sort(byUrgency)

  return (
    <div className="p-8 space-y-8">
      <PageHeader
        title="Home"
        description={new Date().toLocaleDateString(undefined, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        })}
      />

      <section aria-labelledby="home-tasks">
        <h2 id="home-tasks" className="text-sm font-medium text-text-muted mb-3">
          Tasks{pending.length > 0 ? ` · ${pending.length} pending` : ''}
        </h2>
        {tasksQuery.isPending ? (
          <TaskListSkeleton />
        ) : tasksQuery.isError ? (
          <ErrorState
            title="Couldn't load tasks."
            error={tasksQuery.error}
            onRetry={() => void tasksQuery.refetch()}
          />
        ) : pending.length === 0 ? (
          <EmptyState
            icon={<ListChecks size={24} />}
            title="No pending tasks"
            description="Nothing is waiting on you."
            action={
              <Link to="/tasks">
                <Button size="sm">Go to tasks</Button>
              </Link>
            }
          />
        ) : (
          <div className="space-y-2">
            {pending.slice(0, 5).map(task => (
              <Link key={task.id} to="/tasks" className="block rounded-xl">
                <Card padding="compact" className="flex items-center gap-3 hover:bg-surface-card transition-colors">
                  <Badge
                    label={task.priority}
                    variant={task.priority === 'high' ? 'danger' : task.priority === 'medium' ? 'warning' : 'default'}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm text-text-secondary" title={task.title}>{task.title}</span>
                  {task.due_date && (
                    <span className={`shrink-0 text-xs ${isOverdue(task) ? 'text-red-700 dark:text-red-400' : 'text-text-muted'}`}>
                      {isOverdue(task) ? 'Overdue · ' : ''}{dueLabel(task)}
                    </span>
                  )}
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="home-finance">
        <h2 id="home-finance" className="text-sm font-medium text-text-muted mb-3">Finance</h2>
        <FinanceWidgets />
      </section>

      <section aria-labelledby="home-cards">
        <h2 id="home-cards" className="text-sm font-medium text-text-muted mb-3">Cards</h2>
        <CardTrackerWidget />
      </section>

      {apps.length > 0 && (
        <section aria-labelledby="home-apps">
          <h2 id="home-apps" className="text-sm font-medium text-text-muted mb-3">Quick access</h2>
          <div className="flex gap-3 flex-wrap">
            {apps.map(app => (
              <a
                key={app.id}
                href={safeHref(app.url)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 bg-surface-elevated hover:bg-surface-card border border-border rounded-xl px-4 py-3 transition-colors group"
              >
                <span className="text-xl" aria-hidden="true">{app.icon}</span>
                <span className="text-sm font-medium text-text-primary">{app.name}</span>
                <ArrowUpRight size={14} className="text-text-muted opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
