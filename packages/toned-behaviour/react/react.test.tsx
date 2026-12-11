// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'

import { tabs } from '../families/index.ts'
import { useBehaviour } from './index.ts'

afterEach(cleanup)

function Tabs({ selected = 0 }: { selected?: number }) {
  const b = useBehaviour(tabs, { id: 'plans', selected })
  return (
    <div {...b.root}>
      <div {...b.props('List')}>
        {['Monthly', 'Yearly'].map((label, item) => (
          <button key={label} type="button" {...b.props('Tab', item)}>
            {label}
          </button>
        ))}
      </div>
      {['£19', '£190'].map((price, item) => (
        <p key={price} {...b.props('Panel', item)}>
          {price}
        </p>
      ))}
      <output>{b.state.selected}</output>
    </div>
  )
}

test('the server render writes the same attributes the web host would', () => {
  const html = renderToString(<Tabs selected={1} />)
  expect(html).toContain('data-behaviour="tabs"')
  expect(html).toContain('id="plans-Tab-1"')
  expect(html).toContain('aria-selected="true"')
  expect(html).toMatch(
    /id="plans-Tab-0"[^>]*tabindex="-1"|tabindex="-1"[^>]*id="plans-Tab-0"/i,
  )
  expect(html).toMatch(/<p[^>]*id="plans-Panel-0"[^>]*hidden=""/)
})

test('a click selects through the mounted host and React renders the new state', () => {
  const view = render(<Tabs />)
  const [, yearly] = view.getAllByRole('tab')
  act(() => yearly?.click())
  expect(view.container.querySelector('output')?.textContent).toBe('1')
  expect(yearly?.getAttribute('aria-selected')).toBe('true')
  expect(view.getAllByRole('tabpanel', { hidden: true })[0]?.hidden).toBe(true)
})

test('arrow keys move focus and selection after hydration-like mount', () => {
  const view = render(<Tabs />)
  const [monthly, yearly] = view.getAllByRole('tab')
  act(() => monthly?.focus())
  act(() => {
    fireEvent.keyDown(monthly as HTMLElement, { key: 'ArrowRight' })
  })
  expect(document.activeElement).toBe(yearly)
  expect(view.container.querySelector('output')?.textContent).toBe('1')
})

test('unmount detaches the host', () => {
  const view = render(<Tabs />)
  const [, yearly] = view.getAllByRole('tab')
  const root = view.container.firstElementChild as HTMLElement
  view.unmount()
  document.body.append(root)
  yearly?.click()
  expect(yearly?.getAttribute('aria-selected')).toBe('false')
  root.remove()
})
