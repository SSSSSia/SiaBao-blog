import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { seriesApi } from '../../api/series'
import { readPosition, savePosition } from '../../utils/readingLibrary'
import Series from './index'

const list = [{
  title: '图检索', slug: 'rag', description: '从索引到查询', cover: '/public/rag.jpg',
  articles: [
    { id: 'a', title: '先构建索引', status: 'published' },
    { id: 'draft', title: '私有草稿', status: 'draft' },
    { id: 'b', title: '再检索问答', status: 'published' },
  ],
}, { title: '没有公开内容', slug: 'writing', articles: [] }]

function openSeries(path = '/series') {
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/series" element={<Series />} />
    <Route path="/series/:slug" element={<Series />} />
  </Routes></MemoryRouter>)
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('列表只展示有公开内容的专栏，封面出错时回退，链接稳定可分享', async () => {
  vi.spyOn(seriesApi, 'list').mockResolvedValue(list)
  openSeries()
  const link = await screen.findByRole('link', { name: /图检索/ })
  expect(link).toHaveAttribute('href', '/series/rag')
  const img = link.querySelector('img')
  expect(img).toHaveAttribute('src', '/public/rag.jpg')
  fireEvent.error(img)
  expect(link.querySelector('img')).toBeNull()
  expect(screen.queryByText('没有公开内容')).toBeNull()
  fireEvent.click(link)
  expect(await screen.findByRole('heading', { level: 1, name: '图检索' })).toBeInTheDocument()
})

it('无已发布专栏时提供时间轴和阅读路线，保留草稿边界', async () => {
  vi.spyOn(seriesApi, 'list').mockResolvedValue([])
  openSeries()
  expect(await screen.findByRole('link', { name: /时间轴/ })).toHaveAttribute('href', '/articles?view=timeline')
  expect(screen.getByRole('link', { name: /阅读路线/ })).toHaveAttribute('href', '/explore?view=routes')
  expect(screen.queryByText(/RAG/)).toBeNull()
})

it('按编辑顺序排列，继续最近未读文章，标记完成后清除续读位置', async () => {
  vi.spyOn(seriesApi, 'list').mockResolvedValue(list)
  savePosition('b', { fraction: 0.57 })
  openSeries('/series/rag')
  expect(await screen.findByRole('link', { name: /继续阅读/ })).toHaveAttribute('href', '/articles/b?series=rag')
  expect(screen.queryByText('私有草稿')).toBeNull()
  const entries = within(screen.getByRole('list', { name: '专栏文章' })).getAllByRole('link')
  expect(entries.map(link => link.getAttribute('href'))).toEqual(['/articles/a?series=rag', '/articles/b?series=rag'])
  expect(screen.getByText(/57%/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /标为已读.*再检索问答/ }))
  expect(readPosition('b')).toBeNull()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  expect(screen.getByRole('link', { name: /继续阅读/ })).toHaveAttribute('href', '/articles/a?series=rag')
  fireEvent.click(screen.getByRole('button', { name: /标为已读.*先构建索引/ }))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByRole('link', { name: /重新阅读/ })).toHaveAttribute('href', '/articles/a?series=rag')
  fireEvent.click(screen.getByRole('button', { name: /标为未读.*先构建索引/ }))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
})

it('请求失败可重试，下线的专栏可返回公开目录', async () => {
  vi.spyOn(seriesApi, 'list').mockRejectedValueOnce(new Error('请求失败')).mockResolvedValue([])
  openSeries('/series/old')
  fireEvent.click(await screen.findByRole('button', { name: '重试' }))
  expect(await screen.findByText(/专栏不存在或已下线/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '返回专栏列表' })).toHaveAttribute('href', '/series')
})
