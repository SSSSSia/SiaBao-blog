import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ArticleManage from './ArticleManage'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('后台分类聚合带鉴权，首次加载和更改每页条数各请求一页文章', async () => {
  localStorage.setItem('my-blog_token', JSON.stringify('admin-test'))
  const pages = []
  const calls = []
  vi.stubGlobal('fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.origin)
    const ok = data => Response.json({ code: '200', data })
    if (pathname === '/api/site/config') return ok({})
    calls.push([searchParams.get('admin'), options.headers.Authorization])
    if (pathname === '/api/articles/facets') return ok({ categories: [{ name: '私有笔记', count: 1 }] })
    const size = Number(searchParams.get('page_size'))
    pages.push(size)
    return ok({ articles: [{ id: '1', title: '分页 ' + size, status: 'draft' }], total: 1 })
  })
  render(<MemoryRouter><ArticleManage /></MemoryRouter>)
  await screen.findByText('分页 5')
  fireEvent.click(screen.getByLabelText('分类'))
  expect(await screen.findByRole('option', { name: '私有笔记' })).toBeVisible()
  fireEvent.click(screen.getByRole('option', { name: '全部分类' }))
  fireEvent.click(screen.getByLabelText('每页条数'))
  fireEvent.click(screen.getByRole('option', { name: '10' }))
  await screen.findByText('分页 10')
  expect(pages).toEqual([5, 10])
  expect(calls).toEqual(Array(3).fill(['1', 'Bearer admin-test']))
})

const draft = {
  id: '1', title: '待发布的随笔', category: '开发', tags: ['前端'], status: 'draft',
  content: '这是一篇正文足够长的随笔。\n\n![示例](/public/uploads/general/missing.jpg)\n\n[参考](/posts/不存在)',
  excerpt: null, updated_at: '2026-12-20T09:38:20.456',
}

async function pendingPosts(items) {
  const edits = []
  const catalogRequests = []
  vi.stubGlobal('fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.origin)
    const ok = data => Response.json({ code: '200', data })
    if (options.method === 'HEAD') return new Response(null, { status: 404 })
    if (pathname === '/api/site/config') return ok({})
    if (pathname === '/api/articles/facets') return ok({ categories: [] })
    if (pathname === '/api/articles') {
      if (!searchParams.has('admin')) {
        catalogRequests.push(url)
        return ok({ articles: [], total: 0 })
      }
      return ok({ articles: items.map(item => ({ ...item, updated_at: '2024-03-01' })), total: items.length })
    }
    const item = items.find(row => pathname === '/api/articles/' + row.id)
    if (options.method === 'PUT') edits.push({ id: item.id, fields: JSON.parse(options.body) })
    return ok(item)
  })
  render(<MemoryRouter><ArticleManage /></MemoryRouter>)
  await screen.findAllByText(items[0].title)
  return { edits, catalogRequests }
}

it('手机收起筛选器后切回桌面仍可筛选，并保留已输入的关键词', async () => {
  const media = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal('matchMedia', () => media)
  await pendingPosts([draft])
  const toggle = screen.getByLabelText('切换筛选器')
  const field = screen.getByPlaceholderText('搜索标题或摘要')
  fireEvent.change(field, { target: { value: '随笔' } })
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(field.closest('[inert]')).not.toBeNull()
  media.matches = false
  act(() => media.dispatchEvent(new Event('change')))
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(field.closest('[inert]')).toBeNull()
  expect(field).toHaveValue('随笔')
  fireEvent.click(screen.getByLabelText('状态'))
  expect(screen.getByRole('listbox')).toBeVisible()
})

it('列表单篇发布提示摘要、失效图片和链接，确认时携带检查过的版本', async () => {
  const { edits } = await pendingPosts([draft])
  fireEvent.click(screen.getByTitle('发布'))
  try {
    expect(await screen.findByText(/尚未填写摘要/)).toBeVisible()
    expect(screen.getByText(/文章链接未找到/)).toBeVisible()
    expect(screen.getByText(/图片不存在/)).toBeVisible()
    expect(edits).toHaveLength(0)
    fireEvent.click(screen.getByText('仍然发布'))
    await waitFor(() => expect(edits).toEqual([{
      id: draft.id, fields: { status: 'published', base_updated_at: draft.updated_at, excerpt: draft.content.slice(0, 100) },
    }]))
  } finally {
    screen.queryByText('取消')?.click()
  }
})

it('批量中有未完成的笔记时整批不提交，提示编辑', async () => {
  const { edits } = await pendingPosts([draft, { ...draft, id: '2', title: '速', content: '短' }])
  fireEvent.click(screen.getByLabelText('全选当前页'))
  fireEvent.click(screen.getByText('批量发布'))
  try {
    expect(await screen.findByText('去编辑')).toBeVisible()
    expect(screen.getByText(/标题至少需要 2 个字符/)).toBeVisible()
    expect(edits).toHaveLength(0)
  } finally {
    fireEvent.click(screen.getByText('取消'))
  }
})

it('批量检查复用一次目录、识别同批重名，取消不提交，跳过已发布文章', async () => {
  const { edits, catalogRequests } = await pendingPosts([draft, {
    ...draft, id: '2', title: draft.title + ' ', excerpt: '第二篇', content: '准备分享的第二篇文章，内容已经齐全。',
  }, { ...draft, id: '3', title: '旧文', status: 'published' }])
  fireEvent.click(screen.getByLabelText('全选当前页'))
  fireEvent.click(screen.getByText('批量发布'))
  try {
    expect((await screen.findAllByText(/同名文章/)).length).toBeGreaterThan(0)
    expect(catalogRequests).toHaveLength(1)
    expect(edits).toHaveLength(0)
    fireEvent.click(screen.getByText('取消'))
    expect(edits).toHaveLength(0)
    fireEvent.click(screen.getByText('批量发布'))
    fireEvent.click(await screen.findByText('仍然发布'))
    await waitFor(() => expect(edits.map(change => change.id)).toEqual(['1', '2']))
    expect(edits[1].fields).toEqual({ status: 'published', base_updated_at: draft.updated_at })
  } finally {
    screen.queryByText('取消')?.click()
  }
})
