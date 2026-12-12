// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { FinanceSummary } from '../../types'
import { FinanceWidgets } from './FinanceWidgets'

const mocks = vi.hoisted(() => ({
  useFinanceSummary: vi.fn(),
}))

vi.mock('../../hooks/useFinance', () => ({
  useFinanceSummary: mocks.useFinanceSummary,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('FinanceWidgets', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
    mocks.useFinanceSummary.mockReset()
  })

  async function render() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(<FinanceWidgets />)
    })
    return container
  }

  it('renders the not-configured message when the summary omits transactions', async () => {
    mocks.useFinanceSummary.mockReturnValue({
      data: { configured: false },
      isLoading: false,
      isError: false,
    })

    const rendered = await render()

    expect(rendered.textContent).toContain('Money Monkey not connected.')
  })

  it('aggregates transactions when the integration is configured', async () => {
    const summary: FinanceSummary = {
      configured: true,
      balance: 100,
      month_income: 200,
      month_expenses: 100,
      recent_transactions: [
        {
          id: 'tx-1',
          amount: 30,
          type: 'expense',
          category: 'Food',
          description: 'Lunch',
          date: '2026-12-10',
        },
      ],
    }
    mocks.useFinanceSummary.mockReturnValue({
      data: summary,
      isLoading: false,
      isError: false,
    })

    const rendered = await render()

    expect(rendered.textContent).toContain('Expenses by category')
    expect(rendered.textContent).toContain('Food')
  })
})
