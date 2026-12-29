import { act, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { watchPublicChanges } from '../../queries/publicClient'
import { articleApi } from '../../api/articles'
import Home from '../Home'
import Category from '../Category'
import Tag from '../Tag'
import ArticleList from './index'

const post = { id: 'a', title: '检索研究', category: 'C++', tags: ['知识 图谱'], published_at: '2025-12-01', status: 'published' }
const draft = { ...post, id: 'd', title: '尚未发布', status: 'draft', tags: ['私密'] }
const ok = data => Response.json({ code: '200', message: 'ok', data })
let articles
let requests

function open(path) {
  const router = createMemoryRouter([
    { path: '/', element: <Home /> },
    { path: '/articles', element: <ArticleList /> },
    { path: '/category/:slug', element: <Category /> },
    { path: '/tag/:slug', element: <Tag /> },
  ], { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  requests = []
  articles = [post, draft]
  vi.stubGlobal('fetch', async (url, options) => {
    const target = new URL(url, 'http://localhost')
    if (target.pathname === '/api/series') return ok([])
    if (target.pathname === '/api/site/config') return ok({})
    if (options.method !== 'GET') return ok({ success: true })
    const page = Number(target.searchParams.get('page') || 1)
    const size = Number(target.searchParams.get('page_size') || 1000)
    requests.push({ page, url, headers: options.headers })
    return ok({ articles: articles.slice((page - 1) * size, page * size), total: articles.length })
  })
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('首页、列表、分类、标签之间导航只下载一次公开元数据，不携带后台令牌', async () => {
  localStorage.setItem('my-blog_token', JSON.stringify('test-admin'))
  const router = open('/')
  await screen.findByText('检索研究')
  for (const path of ['/articles', '/category/C%2B%2B', '/tag/知识-图谱']) {
    await act(() => router.navigate(path))
    await screen.findByText('检索研究')
    expect(screen.queryByText('尚未发布')).toBeNull()
  }
  expect(requests).toHaveLength(1)
  expect(requests[0].headers.Authorization).toBeUndefined()
  expect(requests[0].url).toContain('status=published')
})

it('跨过第一千篇仍能显示最新文章、末页新分类和标签', async () => {
  articles = Array.from({ length: 1000 }, (_, n) => ({ ...post, id: String(n), title: '笔记' + n }))
  articles.push({ ...post, id: 'tail', title: '最后一篇', category: '其他', tags: ['尾页'], published_at: '2026-01-01' })
  const router = open('/')
  await screen.findByText('最后一篇')
  await act(() => router.navigate('/tag/尾页'))
  await screen.findByText('最后一篇')
  expect(requests.map(row => row.page)).toEqual([1, 2])
})

it('后台下线和发布后立即刷新当前列表，修订稿保存不会修改访客缓存', async () => {
  open('/articles')
  await screen.findByText('检索研究')
  await act(() => articleApi.saveRevision('a', { title: '未发布修改' }))
  expect(requests).toHaveLength(1)
  articles = [draft]
  await act(() => articleApi.update('a', { status: 'draft' }))
  await waitFor(() => expect(screen.queryByText('检索研究')).toBeNull())
  articles = [{ ...post, title: '新版检索研究' }]
  await act(() => articleApi.update('a', { status: 'published' }))
  await screen.findByText('新版检索研究')
  expect(screen.queryByText('尚未发布')).toBeNull()
})

it('另一个标签页更新时重新取数，延迟返回的旧公开列表不会覆盖新版', async () => {
  let delay
  vi.spyOn(articleApi, 'getList').mockImplementationOnce(() => new Promise(done => { delay = done }))
  const stop = watchPublicChanges()
  try {
    open('/category/C%2B%2B')
    await waitFor(() => expect(delay).toBeTypeOf('function'))
    articles = [{ ...post, title: '其他窗口发布' }]
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'siabao-public-content-changed' })))
    await screen.findByText('其他窗口发布')
    await act(async () => delay({ articles: [post] }))
    expect(screen.queryByText('检索研究')).toBeNull()
    expect(screen.getByText('其他窗口发布')).toBeVisible()
  } finally {
    stop()
  }
})

it('分类页的网络错误可重试，恢复后区分真实空分类', async () => {
  vi.spyOn(articleApi, 'getList').mockRejectedValueOnce(new Error('offline'))
  const router = open('/category/C%2B%2B')
  const retry = await screen.findByText('重试')
  await act(async () => retry.click())
  await screen.findByText('检索研究')
  await act(() => router.navigate('/category/不存在'))
  expect(await screen.findByText('分类不存在')).toBeVisible()
  expect(screen.queryByText('检索研究')).toBeNull()
})
