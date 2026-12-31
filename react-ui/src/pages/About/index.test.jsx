import { act, fireEvent, render, screen } from '@testing-library/react'
import About from './index'

vi.mock('../../components/layout/Header', () => ({ default: () => null }))
vi.mock('../../components/layout/Footer', () => ({ default: () => null }))
vi.mock('../../api/siteConfig', () => ({
  siteConfigApi: {
    getConfig: async () => ({
      user_profile: { name: '测试', email: 'test@example.com', avatar: '/public/test.png' },
    }),
    getRunningDays: async () => null,
  },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('重复复制会重新计时，关闭时保留提示内容供淡出', async () => {
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } })
  render(<About />)
  const copy = await screen.findByRole('button', { name: 'Email' })
  vi.useFakeTimers()
  await act(async () => { fireEvent.click(copy) })
  const tip = screen.getByRole('status')
  expect(tip).toHaveTextContent('邮箱已复制：test@example.com')
  act(() => vi.advanceTimersByTime(1500))
  await act(async () => { fireEvent.click(copy) })
  act(() => vi.advanceTimersByTime(500))
  expect(screen.getByRole('status')).toBe(tip)
  act(() => vi.advanceTimersByTime(1500))
  expect(tip).toHaveAttribute('aria-hidden', 'true')
  expect(tip).toHaveTextContent('邮箱已复制：test@example.com')
})
