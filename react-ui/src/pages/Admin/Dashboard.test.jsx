import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { statisticsApi } from '../../api/statistics'
import Dashboard from './Dashboard'
import Heatmap from './Heatmap'

afterEach(() => vi.restoreAllMocks())

const dates = {
  '2026-02-01': { count: 1, articles: [{ title: '术语梳理' }] },
  '2026-12-28': { count: 2, articles: [{ title: '年末笔记' }, { title: '一次检索实验' }] },
}

it('概览和热力图失败可分别重试，保留写文章入口，失败时不显示虚假的零值', async () => {
  vi.spyOn(statisticsApi, 'getActivity').mockResolvedValue({ covered: 0, posts: [] })
  vi.spyOn(statisticsApi, 'getOperations').mockResolvedValue({
    checked_at: '2026-12-29T15:00:00Z', checks: [{ key: 'article', state: 'ok', detail: '正文正常' }],
  })
  const stats = vi.spyOn(statisticsApi, 'getStatistics').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ total_articles: 42, published_articles: 40, draft_count: 2,
      category_count: 5, tag_count: 31, total_views: 12345 })
  const map = vi.spyOn(statisticsApi, 'getHeatmap').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ dates, year: 2026, years: [2026, 2024] })
    .mockResolvedValueOnce({ dates: {}, year: 2024, years: [2026, 2024] })
    .mockResolvedValue({ dates, year: 2026, years: [2026, 2024] })
  render(<MemoryRouter><Dashboard /></MemoryRouter>)
  expect(screen.getByRole('link', { name: '写文章' })).toHaveAttribute('href', '/admin/articles/new')
  const retry = await screen.findByRole('button', { name: '重试加载概览' })
  expect(screen.queryByText('0')).toBeNull()
  fireEvent.click(retry)
  expect(await screen.findByText('12,345')).toBeVisible()
  expect(screen.getByText('42')).toBeVisible()
  expect(screen.getByText(/已发布 40/)).toHaveTextContent('草稿 2')
  fireEvent.click(screen.getByRole('button', { name: '重试加载写作活跃度' }))
  fireEvent.click(await screen.findByRole('button', { name: /上一年（2024）/ }))
  expect(await screen.findByText(/2024 年/)).toBeVisible()
  expect(map).toHaveBeenLastCalledWith(2024)
  fireEvent.click(screen.getByRole('button', { name: /下一年（2026）/ }))
  expect(await screen.findByText(/2026 年/)).toBeVisible()
  expect(map).toHaveBeenCalledTimes(3)
  expect(stats).toHaveBeenCalledTimes(2)
})

it('热力图按年统计，点击或键盘聚焦有记录的日期即可阅读标题', () => {
  render(<Heatmap data={dates} year={2026} years={[2026]} />)
  const day = screen.getByRole('button', { name: /2026年12月28日.*2 篇/ })
  fireEvent.click(day)
  expect(screen.getByText('年末笔记')).toBeVisible()
  expect(screen.getByText('一次检索实验')).toBeVisible()
  fireEvent.focus(screen.getByRole('button', { name: /2026年2月1日.*1 篇/ }))
  expect(screen.getByText('术语梳理')).toBeVisible()
  expect(screen.queryByText('年末笔记')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下一个写作日' }))
  expect(screen.getByText('年末笔记')).toBeVisible()
  expect(screen.getByRole('button', { name: '下一个写作日' })).toBeDisabled()
})
