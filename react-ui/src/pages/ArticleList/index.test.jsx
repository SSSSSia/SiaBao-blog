import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import ScrollToTop from '../../components/common/ScrollToTop'
import { articleApi } from '../../api/articles'
import { toggleReadingItem } from '../../utils/readingLibrary'
import { recentSearches } from '../../utils/searchHistory'
import Search from '../Search'
import ArticleList from './index'

const posts = Array.from({ length: 8 }, (_, i) => ({
  id: String(i),
  title: '笔记 ' + i,
  status: 'published',
  excerpt: '摘要 ' + i,
  category: 'Data Engineering',
  tags: ['C++'],
  published_at: i < 4 ? '2026-03-0' + (8 - i) : '2025-12-0' + (8 - i),
  stats: { views: i, likes: 8 - i },
}))
const match = {
  ...posts[3], match_heading_index: 0, match_heading: '读写文件',
  match_excerpt: '<img src=x onerror=alert(1)> 读取 Parquet 文件',
}

function openList(entry) {
  const router = createMemoryRouter([{
    element: <><ScrollToTop /><Outlet /></>,
    children: [
      { path: '/articles', element: <ArticleList /> },
      { path: '/search', element: <Search /> },
      { path: '/articles/:id', element: <div>文章正文</div> },
    ],
  }], { initialEntries: [entry] })
  render(<RouterProvider router={router} />)
  return router
}

const params = router => Object.fromEntries(new URLSearchParams(router.state.location.search))
const button = name => screen.getByRole('button', { name })
const titles = () => screen.queryAllByRole('article').map(item => within(item).getByRole('heading').textContent)

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(articleApi, 'getList').mockResolvedValue({ articles: posts, total: posts.length })
  vi.spyOn(articleApi, 'search').mockResolvedValue({ articles: [match], total: 1 })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it.each(['/articles', '/search'])('%s 的旧链接走同一全文查询，保留正文片段并直达首节', async path => {
  const router = openList(path + '?q=parquet&category=data-engineering&tag=c%2B%2B')
  const result = await screen.findByRole('article')
  expect(articleApi.search).toHaveBeenCalledWith(expect.objectContaining({
    q: 'parquet', status: 'published', category: 'Data Engineering', tags: 'C++',
  }))
  expect(within(result).getByText('Parquet', { selector: 'mark' })).toBeInTheDocument()
  expect(result).toHaveTextContent('<img src=x onerror=alert(1)>')
  expect(result.querySelector('img')).toBeNull()
  expect(result).toHaveTextContent('读写文件')
  const link = within(result).getByRole('link')
  expect(link).toHaveAttribute('href', '/articles/3#section-0')
  fireEvent.click(link)
  expect(await screen.findByText('文章正文')).toBeInTheDocument()
  expect(router.state.location.hash).toBe('#section-0')
  expect(recentSearches()).toEqual(['parquet'])
})

it('从 URL 读取页码与排序，切视图保留页码，改排序、每页篇数与标签回到第一页', async () => {
  const router = openList('/articles?page=2&sort=popular&category=data-engineering')
  await screen.findByText('笔记 2')
  expect(titles()).toEqual(['笔记 2', '笔记 1', '笔记 0'])
  fireEvent.click(screen.getByText('紧凑', { selector: 'button' }))
  expect(params(router)).toMatchObject({ view: 'compact', page: '2' })
  fireEvent.click(screen.getByLabelText('排序'))
  fireEvent.click(screen.getByRole('option', { name: '点赞最多' }))
  expect(params(router)).toEqual({ sort: 'liked', category: 'data-engineering', view: 'compact' })
  fireEvent.click(screen.getByLabelText('下一页'))
  expect(params(router).page).toBe('2')
  fireEvent.click(screen.getByLabelText('每页篇数'))
  fireEvent.click(screen.getByRole('option', { name: '10 篇 / 页' }))
  expect(titles()).toHaveLength(8)
  expect(params(router).pageSize).toBe('10')
  expect(params(router).page).toBeUndefined()
  fireEvent.click(screen.getByLabelText('筛选标签 C++'))
  expect(params(router).tag).toBe('c++')
  expect(articleApi.getList).toHaveBeenCalledTimes(1)
})

it('时间轴按年月倒序分组，兼容 page_size，并将超出范围的页码替换为有效值', async () => {
  const router = openList('/articles?view=timeline&page_size=10&page=77')
  await screen.findByRole('heading', { name: '2026 年 3 月' })
  expect(screen.getByRole('heading', { name: '2025 年 12 月' })).toBeInTheDocument()
  expect(titles()).toEqual(posts.map(article => article.title))
  await waitFor(() => expect(params(router).page).toBeUndefined())
})

it('收藏、稍后阅读与标签可组合，本地清除记录后过滤结果及时更新', async () => {
  toggleReadingItem('favorites', 2)
  toggleReadingItem('readLater', 4)
  const router = openList('/articles?library=favorites&tag=c%2B%2B')
  await screen.findByText('笔记 2')
  expect(titles()).toEqual(['笔记 2'])
  fireEvent.click(button('稍后阅读'))
  expect(params(router)).toMatchObject({ library: 'later', tag: 'c++' })
  expect(titles()).toEqual(['笔记 4'])
  act(() => toggleReadingItem('readLater', 4))
  expect(titles()).toEqual([])
  fireEvent.click(button('清除全部'))
  expect(titles()).toHaveLength(5)
})

it('只在第二页数据重新加载完成后恢复返回位置，禁用存储仍然有效', async () => {
  const router = openList('/articles?page=2&view=compact')
  const article = await screen.findByText('笔记 6')
  vi.stubGlobal('scrollY', 475)
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('禁用存储') })
  fireEvent.click(article)
  await screen.findByText('文章正文')
  vi.stubGlobal('scrollY', 0)
  let resolve
  articleApi.getList.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  window.scrollTo.mockClear()
  await act(() => router.navigate(-1))
  expect(window.scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ top: 475 }))
  await act(async () => resolve({ articles: posts, total: posts.length }))
  expect(titles()).toEqual(['笔记 5', '笔记 6', '笔记 7'])
  expect(window.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 475 }))
  expect(params(router)).toEqual({ page: '2', view: 'compact' })
})

it('网络错误可重试，换词后旧响应不会覆盖新结果', async () => {
  let resolve
  articleApi.search.mockRejectedValueOnce(new Error('网络错误'))
    .mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const router = openList('/search?q=old')
  fireEvent.click(await screen.findByRole('button', { name: '重试' }))
  await waitFor(() => expect(articleApi.search).toHaveBeenCalledTimes(2))
  await act(() => router.navigate('/search?q=parquet'))
  await screen.findByText('笔记 3')
  await act(async () => resolve({ articles: [posts[0]], total: 1 }))
  expect(titles()).toEqual(['笔记 3'])
})
