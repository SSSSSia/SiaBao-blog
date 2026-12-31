import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import ScrollToTop from '../../components/common/ScrollToTop'
import { publicClient } from '../../queries/publicClient'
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
    q: 'parquet', status: 'published',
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

it('切换显示方式时列表按方向滑入，快速切换取消上次动画，减少动态效果时直接切换', async () => {
  const router = openList('/articles?view=compact&page=2')
  const results = (await screen.findByText('笔记 6')).closest('.archive-results')
  const cancel = vi.fn()
  results.animate = vi.fn(() => ({ cancel }))
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const views = within(screen.getByRole('group', { name: '显示方式' }))
  const mode = name => views.getByRole('button', { name })

  fireEvent.click(mode('紧凑'))
  expect(results.animate).not.toHaveBeenCalled()
  fireEvent.click(mode('时间轴'))
  expect(mode('时间轴')).toHaveAttribute('aria-pressed', 'true')
  expect(results.animate.mock.calls[0][0][0].transform).toMatch(/^translateX\(\d+px\)$/)
  fireEvent.click(mode('卡片'))
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(results.animate.mock.calls[1][0][0].transform).toMatch(/^translateX\(-\d+px\)$/)
  expect(params(router)).toEqual({ page: '2' })

  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  await act(() => router.navigate(-1))
  expect(mode('时间轴')).toHaveAttribute('aria-pressed', 'true')
  expect(results.animate).toHaveBeenCalledTimes(2)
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
  const group = screen.getByRole('group', { name: '本机阅读记录' })
  const marker = group.querySelector('.selection-indicator')
  expect(marker).toBeVisible()
  expect(titles()).toEqual(['笔记 2'])
  fireEvent.click(button('稍后阅读'))
  expect(group.querySelector('.selection-indicator')).toBe(marker)
  expect(params(router)).toMatchObject({ library: 'later', tag: 'c++' })
  expect(titles()).toEqual(['笔记 4'])
  act(() => toggleReadingItem('readLater', 4))
  expect(titles()).toEqual([])
  fireEvent.click(button('清除全部'))
  expect(marker).toHaveAttribute('hidden')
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
  // 模拟停留在正文时列表缓存已经失效。
  publicClient.clear()
  let resolve
  articleApi.getList.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  window.scrollTo.mockClear()
  await act(() => router.navigate(-1))
  expect(window.scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ top: 475 }))
  await act(async () => resolve({ articles: posts, total: posts.length }))
  await screen.findByText('笔记 6')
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

const examples = [
  { ...posts[0], category: 'RAG', tags: ['RAG'] },
  { ...posts[1], category: 'HippoRAG', tags: ['RAG', 'Knowledge Graph'] },
  { ...posts[2], category: 'HippoRAG', tags: ['RAG', 'Graph'] },
  { ...posts[3], category: 'Rust', tags: ['编程'] },
]

it('标签、分类和清除只过渡结果区，连续操作取消前一次动画，减少动态效果时直接更新', async () => {
  articleApi.getList.mockResolvedValue({ articles: examples })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  openList('/articles')
  const results = (await screen.findByText('笔记 1')).closest('.archive-results')
  const cancel = vi.fn()
  results.animate = vi.fn(() => ({ cancel }))
  fireEvent.click(screen.getByLabelText('筛选标签 RAG'))
  expect(results.animate).toHaveBeenCalledTimes(1)
  const [from, to] = results.animate.mock.calls[0][0]
  expect(from.transform).toMatch(/^translateY\(\d+px\)$/)
  expect(from.opacity).toBeLessThan(to.opacity)
  fireEvent.click(screen.getByLabelText('筛选分类 HippoRAG'))
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(results.animate).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText('清除全部'))
  expect(results.animate).toHaveBeenCalledTimes(3)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  fireEvent.click(screen.getByLabelText('筛选标签 编程'))
  expect(results.animate).toHaveBeenCalledTimes(3)
  expect(screen.queryByText('笔记 1')).toBeNull()
})

it('异步换词时保留不可操作的原列表，收到结果后再过渡，空结果同样过渡', async () => {
  let finish
  articleApi.search.mockImplementationOnce(() => new Promise(done => { finish = done }))
    .mockResolvedValueOnce({ articles: [], total: 0 })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const router = openList('/search')
  const results = (await screen.findByText('笔记 1')).closest('.archive-results')
  results.animate = vi.fn(() => ({ cancel: vi.fn() }))
  await act(() => router.navigate('/search?q=parquet'))
  expect(results.closest('[inert]')).not.toBeNull()
  expect(results.animate).not.toHaveBeenCalled()
  await act(async () => finish({ articles: [match], total: 1 }))
  await waitFor(() => expect(results.animate).toHaveBeenCalledTimes(1))
  expect(results.closest('[inert]')).toBeNull()
  expect(screen.queryByText('笔记 1')).toBeNull()
  await act(() => router.navigate('/search?q=nothing'))
  await screen.findByText('未找到相关文章')
  expect(results.animate).toHaveBeenCalledTimes(2)
})

it('关键词结果、侧栏和卡片使用同一批数据，切换条件不会重搜，卡片上的分类和标签独立可点', async () => {
  articleApi.getList.mockResolvedValue({ articles: examples })
  articleApi.search.mockResolvedValue({ articles: examples.slice(0, 3) })
  const router = openList('/search?q=检索&sort=liked')
  const first = (await screen.findByText('笔记 1')).closest('article')
  expect(screen.queryByLabelText('筛选分类 Rust')).toBeNull()
  expect(screen.getByLabelText('筛选标签 RAG')).toHaveTextContent('3')
  const chip = within(first).getByRole('button', { name: '按标签 Knowledge Graph 筛选' })
  expect(chip.closest('a')).toBeNull()
  fireEvent.click(chip)
  expect(params(router)).toEqual({ q: '检索', sort: 'liked', tag: 'knowledge-graph' })
  expect(titles()).toEqual(['笔记 1'])
  expect(screen.queryByLabelText('筛选分类 RAG')).toBeNull()
  fireEvent.click(within(first).getByRole('button', { name: '按分类 HippoRAG 筛选' }))
  expect(params(router).category).toBe('hipporag')
  fireEvent.click(screen.getByLabelText('移除标签筛选'))
  expect(titles()).toHaveLength(2)
  expect(screen.getByLabelText('筛选标签 RAG')).toHaveTextContent('2')
  expect(articleApi.search).toHaveBeenCalledTimes(1)
  expect(articleApi.getList).toHaveBeenCalledTimes(1)
})

it('抽屉按草稿预览结果数，关闭不生效，重置也要应用才改变 URL', async () => {
  articleApi.getList.mockResolvedValue({ articles: examples })
  const router = openList('/articles?tag=rag&sort=liked')
  await screen.findByText('笔记 1')
  const open = () => {
    fireEvent.click(screen.getByText('筛选', { selector: 'button' }))
    return within(screen.getByRole('dialog'))
  }
  let drawer = open()
  fireEvent.click(drawer.getByText('查看 3 篇文章'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(params(router)).toEqual({ tag: 'rag', sort: 'liked' })
  drawer = open()
  fireEvent.click(drawer.getByLabelText('筛选分类 HippoRAG'))
  expect(drawer.getByText('查看 2 篇文章')).toBeEnabled()
  expect(params(router).category).toBeUndefined()
  fireEvent.click(drawer.getByLabelText('关闭筛选面板'))
  expect(params(router)).toEqual({ tag: 'rag', sort: 'liked' })
  drawer = open()
  fireEvent.click(drawer.getByLabelText('筛选分类 HippoRAG'))
  fireEvent.click(drawer.getByText('查看 2 篇文章'))
  expect(params(router)).toEqual({ category: 'hipporag', tag: 'rag', sort: 'liked' })
  drawer = open()
  fireEvent.click(drawer.getByText('重置'))
  expect(params(router).tag).toBe('rag')
  fireEvent.click(drawer.getByText('查看 4 篇文章'))
  expect(params(router)).toEqual({ sort: 'liked' })
  expect(titles()).toHaveLength(4)
})

it('组合无结果和已失效链接仍能逐项移除，保留其他筛选', async () => {
  articleApi.getList.mockResolvedValue({ articles: examples })
  const router = openList('/articles?category=old&tag=rag&view=compact')
  await screen.findByText('未找到相关文章')
  fireEvent.click(screen.getByLabelText('清除分类'))
  expect(params(router)).toEqual({ tag: 'rag', view: 'compact' })
  expect(titles()).toHaveLength(3)
})

it('在列表中段点分类和标签，再后退时恢复筛选前的位置', async () => {
  articleApi.getList.mockResolvedValue({ articles: examples })
  const router = openList('/articles')
  await screen.findByText('笔记 1')
  vi.stubGlobal('scrollY', 550)
  window.scrollTo.mockImplementation(({ top }) => { window.scrollY = top })
  fireEvent.click(screen.getByLabelText('筛选标签 RAG'))
  expect(window.scrollY).toBe(0)
  vi.stubGlobal('scrollY', 180)
  fireEvent.click(screen.getByLabelText('筛选分类 HippoRAG'))
  expect(window.scrollY).toBe(0)
  await act(() => router.navigate(-1))
  expect(window.scrollY).toBe(180)
  await act(() => router.navigate(-1))
  expect(window.scrollY).toBe(550)
})

it('Esc 关闭筛选抽屉时保持滚动锁，退出完成后才卸载并还原焦点', async () => {
  openList('/articles')
  await screen.findByText('笔记 1')
  const trigger = screen.getByText('筛选', { selector: 'button' })
  trigger.focus()
  fireEvent.click(trigger)
  const drawer = screen.getByRole('dialog')
  let finish
  const finished = new Promise(resolve => { finish = resolve })
  drawer.getAnimations = () => [{ transitionProperty: 'transform', finished }]
  const cancel = new Event('cancel', { cancelable: true })
  fireEvent(drawer, cancel)
  expect(cancel.defaultPrevented).toBe(true)
  expect(drawer).toHaveAttribute('inert')
  expect(document.body.style.overflow).toBe('hidden')
  await act(async () => finish())
  expect(drawer).not.toBeInTheDocument()
  expect(document.body.style.overflow).toBe('')
  expect(trigger).toHaveFocus()
})

it('键盘关闭筛选面板时焦点回到打开它的按钮', async () => {
  openList('/articles')
  await screen.findByText('笔记 1')
  const trigger = screen.getByText('筛选', { selector: 'button' })
  trigger.focus()
  fireEvent.click(trigger)
  const close = screen.getByLabelText('关闭筛选面板')
  close.focus()
  fireEvent.click(close)
  expect(trigger).toHaveFocus()
})
