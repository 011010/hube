// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { BottomNav } from './BottomNav'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('BottomNav', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    container = null
  })

  async function render(path = '/') {
    const onMore = vi.fn()
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={[path]}>
          <BottomNav onMore={onMore} />
        </MemoryRouter>,
      )
    })
    return { onMore, container: container! }
  }

  it('renders the primary destinations and the More action', async () => {
    const { container } = await render()

    const labels = Array.from(container.querySelectorAll('a, button')).map(el => el.textContent)
    expect(labels).toEqual(['Home', 'Tasks', 'Notes', 'Calendar', 'More'])
  })

  it('marks the current route as active', async () => {
    const { container } = await render('/tasks')

    // NavLink marks the active destination with aria-current, which survives
    // restyling; matching a utility class made this test break on a color change.
    const active = container.querySelector('a[aria-current="page"]')
    expect(active?.textContent).toBe('Tasks')
  })

  it('opens the drawer from More', async () => {
    const { onMore, container } = await render()

    const more = Array.from(container.querySelectorAll('button')).find(b =>
      b.textContent?.includes('More'),
    )
    await act(async () => more!.click())
    expect(onMore).toHaveBeenCalledTimes(1)
  })
})
