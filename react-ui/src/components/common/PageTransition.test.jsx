import { act, render, screen, waitFor } from '@testing-library/react'
import PageTransition from './PageTransition'

afterEach(() => vi.unstubAllGlobals())

function page(loading) {
  return (
    <PageTransition loading={loading} className="settings" fallback={<p>加载中</p>}>
      <input aria-label="站点名称" />
    </PageTransition>
  )
}

it('加载占位淡出时立即交出交互，清理后保留新页面的输入和焦点', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const { rerender } = render(page(true))
  const placeholder = screen.getByText('加载中').parentElement
  placeholder.style.opacity = '1'
  const motion = { cancel: vi.fn() }
  placeholder.animate = vi.fn(() => motion)
  rerender(page(false))
  expect(placeholder).toHaveAttribute('inert')
  expect(placeholder.animate).toHaveBeenCalledTimes(1)
  const input = screen.getByLabelText('站点名称')
  expect(input.closest('.settings')).toHaveClass('page-reveal')
  input.focus()
  input.value = 'SiaBao'
  act(() => motion.onfinish())
  expect(placeholder).not.toBeInTheDocument()
  expect(input).toHaveFocus()
  expect(input).toHaveValue('SiaBao')
})

it('减少动态效果时直接显示内容，不保留旧占位', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { rerender } = render(page(true))
  const placeholder = screen.getByText('加载中').parentElement
  placeholder.style.opacity = '1'
  placeholder.animate = vi.fn()
  rerender(page(false))
  expect(screen.getByLabelText('站点名称')).toBeVisible()
  expect(placeholder.animate).not.toHaveBeenCalled()
  await waitFor(() => expect(placeholder).not.toBeInTheDocument())
})
