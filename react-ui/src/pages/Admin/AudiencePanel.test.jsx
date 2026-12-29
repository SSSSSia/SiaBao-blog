import { fireEvent, render, screen } from '@testing-library/react'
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

it('统计加载失败后独立重试，不用零值冒充缺失的历史数据', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...sample(7), daily: Array(7).fill(null), covered: 0 })
  render(<AudiencePanel />)
  fireEvent.click(await screen.findByText('重试'))
  expect(await screen.findByText(/还没有访问记录/)).toBeVisible()
  expect(screen.queryByText('0%')).toBeNull()
})

it('逐日趋势支持方向键并区分缺少历史和零次访问，选择文章后仍按实际天数展示', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockResolvedValue({
    ...sample(7), daily: [null, null, null, null, null, 0, 7],
  })
  render(<AudiencePanel />)
  const last = await screen.findByRole('button', { name: '2026-12-30，7 次' })
  fireEvent.keyDown(last, { key: 'ArrowLeft' })
  const first = screen.getByRole('button', { name: '2026-12-29，0 次' })
  expect(first).toHaveFocus()
  expect(first).toHaveAttribute('aria-pressed', 'true')
  fireEvent.keyDown(first, { key: 'Home' })
  const missing = screen.getByRole('button', { name: '2026-12-24，暂无记录' })
  expect(missing).toHaveFocus()
  expect(screen.getByText(/12\/24/, { selector: '[aria-live]' })).toHaveTextContent('暂无记录')
  fireEvent.keyDown(missing, { key: 'End' })
  expect(last).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: '查看 Rust 入门 的趋势' }))
  expect(screen.getByText(/暂无完整上期数据/)).toBeVisible()
})

it('只有一天采集值时显示数值柱，之前的日期仍标记为未记录', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockResolvedValue({
    ...sample(7), covered: 1, daily: [...Array(6).fill(null), 8],
  })
  render(<AudiencePanel />)
  const observed = await screen.findByRole('button', { name: '2026-12-30，8 次' })
  expect(observed).toHaveTextContent('8')
  expect(screen.getAllByRole('button', { name: /，暂无记录/ })).toHaveLength(6)
  fireEvent.click(screen.getByRole('button', { name: '前一天' }))
  expect(screen.getByRole('button', { name: '2026-12-29，暂无记录' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: '后一天' }))
  expect(observed).toHaveAttribute('aria-pressed', 'true')
})
