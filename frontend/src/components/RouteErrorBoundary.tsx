import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { ErrorBoundary } from './ErrorBoundary'

/**
 * Route-level error boundary. Keying it by pathname gives each route a fresh
 * boundary, so a crash on one page does not keep showing its fallback after
 * the user navigates somewhere else.
 */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
}
