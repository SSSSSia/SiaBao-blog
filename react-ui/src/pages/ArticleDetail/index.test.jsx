import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import ArticleDetail from './index'

const article = {
  id: 'guide',
  title: '写作指南',
  slug: 'guide',
  content: '第一段正文。',
  excerpt: '第一段正文。',
  category: '随笔',
  tags: ['写作'],
  status: 'published',
  published_at: '2026-01-15T10:00:00Z',
  created_at: '2026-01-15T10:00:00Z',
  updated_at: '2026-01-15T10:00:00Z',
  stats: { views: 7, likes: 3 },
}

const success = (data) => Response.json({ code: '200', message: 'ok', data })

function openArticle(getDetail) {
  vi.stubGlobal('fetch', async (url) => {
    const path = url.split('?')[0]
    if (path === '/api/articles') {
      return success({ articles: [], total: 0, page: 1, page_size: 1000 })
    }
    if (path.endsWith('/views')) return success({ views: 8 })
    return getDetail(path)
  })
  const router = createMemoryRouter(
    [{ path: '/articles/:id', element: <ArticleDetail /> }],
    { initialEntries: ['/articles/guide'] },
  )
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => vi.unstubAllGlobals())

describe('文章详情', () => {
  it.each([
    ['HTTP 404', () => new Response(null, { status: 404 })],
    ['业务 404', () => Response.json({ code: '404', message: 'Article not found', data: null })],
    ['空文章', () => success(null)],
  ])('%s 时结束加载并提供返回文章列表的入口', async (_, response) => {
    openArticle(response)

    expect(await screen.findByText(/文章不存在/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回文章列表' })).toHaveAttribute('href', '/articles')
    expect(screen.queryByRole('button', { name: /重试/ })).not.toBeInTheDocument()
  })

  it('网络故障后可直接重试并显示原文章', async () => {
    const user = userEvent.setup()
    let offline = true
    openArticle(() => {
      if (offline) throw new TypeError('Failed to fetch')
      return success(article)
    })

    const retry = await screen.findByRole('button', { name: /重试/ })
    expect(screen.queryByText(/文章不存在/)).not.toBeInTheDocument()
    offline = false
    await user.click(retry)
    expect(await screen.findByText('第一段正文。')).toBeInTheDocument()
  })

  it('切换文章后迟到的旧响应不会覆盖当前正文', async () => {
    let finishFirstRequest
    const pending = new Promise((resolve) => { finishFirstRequest = resolve })
    const router = openArticle((path) => path === '/api/articles/guide'
      ? pending
      : success({ ...article, id: 'next', title: '第二篇', content: '新文章的内容。' }))

    await act(() => router.navigate('/articles/next'))
    expect(await screen.findByText('新文章的内容。')).toBeInTheDocument()
    await act(async () => finishFirstRequest(success(article)))
    expect(screen.getByText('新文章的内容。')).toBeInTheDocument()
  })

  it('首个元素是同名一级标题时只显示页头标题，目录从下一节开始', async () => {
    openArticle(() => success({ ...article, content: '# **写作**指南\n\n## 开始写作' }))

    expect(await screen.findByRole('link', { name: '开始写作' }, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('link', { name: '写作指南' })).not.toBeInTheDocument()
  })

  it('保留不同的首标题以及后文与文章同名的标题', async () => {
    openArticle(() => success({ ...article, content: '# 序言\n\n# 写作指南' }))

    expect(await screen.findByRole('link', { name: '序言' }, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '写作指南' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(3)
  })

  it('首段之后第一个一级标题与页头同名时仍保留该章节', async () => {
    openArticle(() => success({ ...article, content: '序言。\n\n# 写作指南' }))

    expect(await screen.findByRole('link', { name: '写作指南' }, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(2)
  })
})
