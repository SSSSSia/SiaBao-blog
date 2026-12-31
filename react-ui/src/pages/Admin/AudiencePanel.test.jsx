import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { statisticsApi } from '../../api/statistics'
import AudiencePanel from './AudiencePanel'

afterEach(() => vi.restoreAllMocks())

function sample(days) {
  const dates = Array.from({ length: days }, (_, i) => '2026-12-' + String(31 - days + i).padStart(2, '0'))
  const daily = [...Array(days - 2).fill(null), 2, 7]
  return {
    covered: 2, dates, daily, views: 4, finished: 1, searches: 5,
    posts: [{ id: 'p', title: 'Rust 入门', daily: daily.map(n => n && n - 2 > 0 ? 3 : n && 1), views: 4, finished: 1, change: null }],
    terms: [{ name: 'rust', count: 4 }], missing: [{ name: '向量数据库', count: 1 }],
    jumps: [{ source: 'Rust 入门', target: '学习方法', count: 1 }],
  }
}

it('近 7 天可切换至单篇与近 30 天，未覆盖时间不伪造数据', async () => {
  const get = vi.spyOn(statisticsApi, 'getActivity').mockImplementation(async days => sample(days))
  render(<AudiencePanel />)
  expect(await screen.findByText('25%')).toBeVisible()
  expect(screen.getByText('向量数据库')).toBeVisible()
  expect(screen.getByText(/学习方法/)).toBeVisible()
  expect(screen.getByText(/已记录 2 天/)).toBeVisible()
  expect(screen.getByLabelText('2026-12-30，7 次')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '查看 Rust 入门 的趋势' }))
  expect(screen.getByLabelText('2026-12-30，3 次')).toBeInTheDocument()
  fireEvent.click(screen.getByText('30 天'))
  expect(await screen.findByLabelText('2026-12-01，暂无记录')).toBeInTheDocument()
  expect(get.mock.calls.map(args => args[0])).toEqual([7, 30])
})

it('日期按钮共用滑块，键盘连续切换期间保留报表高度，不展示旧数据或迟到结果', async () => {
  const user = userEvent.setup()
  let finishMonth, finishWeek
  const get = vi.spyOn(statisticsApi, 'getActivity')
    .mockResolvedValueOnce(sample(7))
    .mockImplementationOnce(() => new Promise(resolve => { finishMonth = resolve }))
    .mockImplementationOnce(() => new Promise(resolve => { finishWeek = resolve }))
  const { container } = render(<AudiencePanel />)
  await screen.findByText('25%')
  const week = screen.getByRole('button', { name: '7 天', pressed: true })
  const month = screen.getByRole('button', { name: '30 天', pressed: false })
  const marker = container.querySelector('.audience-period .selection-indicator')
  expect(marker).toHaveAttribute('aria-hidden', 'true')
  const report = container.querySelector('.audience-report')
  Object.defineProperty(report, 'offsetHeight', { value: 563 })

  month.focus()
  await user.keyboard('{Enter}')
  expect(month).toHaveFocus()
  expect(month).toHaveAttribute('aria-pressed', 'true')
  expect(week).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('status')).toHaveStyle({ minHeight: '563px' })
  expect(screen.queryByText('25%')).toBeNull()
  expect(screen.queryByLabelText('逐日趋势')).toBeNull()

  await user.click(week)
  expect(week).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('status')).toHaveStyle({ minHeight: '563px' })
  expect(marker).toBeInTheDocument()
  await act(async () => finishWeek({ ...sample(7), finished: 2 }))
  expect(screen.getByText('50%')).toBeVisible()
  expect(screen.queryByText('正在加载访问统计…')).toBeNull()
  await act(async () => finishMonth(sample(30)))
  expect(screen.getByText('50%')).toBeVisible()
  expect(screen.queryByLabelText('2026-12-01，暂无记录')).toBeNull()
  await user.click(week)
  expect(get.mock.calls.map(args => args[0])).toEqual([7, 30, 7])
})

it('切换周期失败后可重试当前周期，不回显上次报表', async () => {
  const get = vi.spyOn(statisticsApi, 'getActivity')
    .mockResolvedValueOnce(sample(7))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(sample(30))
  render(<AudiencePanel />)
  await screen.findByText('25%')
  fireEvent.click(screen.getByRole('button', { name: '30 天' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法加载')
  expect(screen.queryByText('25%')).toBeNull()
  expect(screen.getByRole('button', { name: '30 天', pressed: true })).toBeEnabled()
  fireEvent.click(screen.getByText('重试'))
  expect(await screen.findByLabelText('2026-12-01，暂无记录')).toBeVisible()
  expect(get.mock.calls.map(args => args[0])).toEqual([7, 30, 30])
})

it('统计加载失败后独立重试，不用零值冒充缺失的历史数据', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...sample(7), daily: Array(7).fill(null), covered: 0 })
  render(<AudiencePanel />)
  fireEvent.click(await screen.findByText('重试'))
  expect(await screen.findByText(/还没有访问记录/)).toBeVisible()
  expect(screen.queryByText('0%')).toBeNull()
})

it('保留全站概览，日期读数随焦点变化，单篇统计只在选中文章时显示', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockResolvedValue(sample(7))
  render(<AudiencePanel />)
  expect(await screen.findByText('9', { selector: 'dd' })).toBeVisible()
  expect(screen.getByText('页面访问').tagName).toBe('DT')
  expect(screen.getByText('阅读量')).toBeVisible()
  const current = screen.getByRole('status')
  expect(current).toHaveTextContent('12/30 · 7 次')
  fireEvent.focus(screen.getByLabelText('2026-12-29，2 次'))
  expect(current).toHaveTextContent('12/29 · 2 次')
  fireEvent.focus(screen.getByLabelText('2026-12-28，暂无记录'))
  expect(current).toHaveTextContent('12/28 · 暂无记录')
  const article = screen.getByRole('button', { name: '查看 Rust 入门 的趋势' })
  fireEvent.click(article)
  expect(screen.getByText('文章阅读 4 次')).toBeVisible()
  expect(screen.getByText('读至文末 25%')).toBeVisible()
  expect(screen.getByText('9', { selector: 'dd' })).toBeVisible()
  fireEvent.click(article)
  expect(screen.queryByText(/文章阅读 4 次/)).toBeNull()
})

it('记录天数常显，统计说明可按需展开', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockResolvedValue(sample(7))
  render(<AudiencePanel />)
  const summary = await screen.findByText('统计说明')
  const explanation = screen.getByText(/重复计数/)
  expect(screen.getByText(/已记录 2 天/)).toBeVisible()
  expect(explanation).not.toBeVisible()
  fireEvent.click(summary)
  expect(explanation).toBeVisible()
  expect(screen.getByText(/保留 60 天/)).toBeVisible()
  fireEvent.click(summary)
  expect(explanation).not.toBeVisible()
})
