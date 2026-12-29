import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { articleApi } from '../../api/articles'
import { seriesApi } from '../../api/series'
import { siteConfigApi } from '../../api/siteConfig'
import { clearReadingHistory, savePosition } from '../../utils/readingLibrary'
import Home from './index'

vi.mock('../../api/articles', () => ({ articleApi: { getList: vi.fn() } }))
vi.mock('../../api/series', () => ({ seriesApi: { list: vi.fn() } }))
vi.mock('../../api/siteConfig', () => ({ siteConfigApi: { getConfig: vi.fn() } }))

const articles = ['索引', '查询', '记忆', '推理', '草稿'].map((title, i) => ({
  id: String(i + 1), title, status: i === 4 ? 'draft' : 'published',
  updated_at: '2026-04-0' + (i + 1),
}))

beforeEach(() => {
  articleApi.getList.mockResolvedValue({ articles })
  siteConfigApi.getConfig.mockResolvedValue({
    featured_article_ids: ['5', 'missing', '2', '2', '1'], recent_articles_count: 1,
  })
  seriesApi.list.mockResolvedValue([{ slug: 'rag', title: '检索入门', articles }])
})
afterEach(() => {
  cleanup()
  clearReadingHistory()
})

it('按站点配置排序、去重精选，最近更新排除精选和下线文章', async () => {
  render(<MemoryRouter><Home /></MemoryRouter>)
  const featured = within(await screen.findByRole('region', { name: '精选文章' }))
  expect(featured.getAllByRole('link').map(link => link.getAttribute('href')))
    .toEqual(['/articles/2', '/articles/1'])
  const recent = within(screen.getByRole('region', { name: '最近更新' }))
  expect(recent.getByRole('link', { name: /推理/ })).toHaveAttribute('href', '/articles/4')
  expect(screen.queryByText('记忆')).toBeNull()
  expect(screen.queryByText('草稿')).toBeNull()
  expect(screen.getByRole('link', { name: /检索入门/ })).toHaveAttribute('href', '/series/rag')
  expect(screen.getByRole('link', { name: /探索星图/ })).toHaveAttribute('href', '/explore')
})

it('专栏请求失败时仍可继续上次未读完的公开文章', async () => {
  savePosition('3', { fraction: 0.42 })
  savePosition('5', { fraction: 0.52 })
  seriesApi.list.mockRejectedValueOnce(new Error('暂时不可用'))
  render(<MemoryRouter><Home /></MemoryRouter>)
  const link = await screen.findByRole('link', { name: /继续阅读.*记忆.*42%/ })
  expect(link).toHaveAttribute('href', '/articles/3')
  expect(screen.queryByText('草稿')).toBeNull()
})
