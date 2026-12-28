import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import ArticleDetail from './index'
import { readPosition } from '../../utils/readingLibrary'

// jsdom 没有 SVG 布局能力，保留实际 Markdown 源码提取、主题切换和 DOM 替换流程。
vi.mock('mermaid', () => {
  let theme
  return {
    default: {
      initialize: (options) => { theme = options.theme },
      render: async (id, source) => ({
        svg: `<svg id="${id}" role="img" aria-label="${theme} ${source}"></svg>`,
      }),
    },
  }
})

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

function openArticle(getDetail, hash = '', recordView = () => success({ views: 8 })) {
  vi.stubGlobal('fetch', async (url) => {
    const path = url.split('?')[0]
    if (path === '/api/articles') {
      return success({ articles: [], total: 0, page: 1, page_size: 1000 })
    }
    if (path.endsWith('/views')) return recordView(path)
    return getDetail(path)
  })
  const router = createMemoryRouter(
    [{ path: '/articles/:id', element: <ArticleDetail /> }],
    { initialEntries: ['/articles/guide' + hash] },
  )
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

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

  it('浏览统计响应延迟时仍可立即定位章节', async () => {
    const user = userEvent.setup()
    let complete
    const view = new Promise(resolve => { complete = resolve })
    openArticle(() => success({ ...article, content: '## 定位' }), '', () => view)
    try {
      await user.click(await screen.findByRole('link', { name: '定位' }))
      await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    } finally {
      await act(async () => complete(success({ views: 8 })))
    }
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

  it('收藏与稍后读各自保存，清除后仍可正常阅读', async () => {
    const user = userEvent.setup()
    const router = openArticle((path) => success({ ...article, id: path.split('/').pop() }))
    await user.click(await screen.findByRole('button', { name: '收藏' }))
    await user.click(screen.getByRole('button', { name: '稍后读' }))
    await act(() => router.navigate('/articles/next'))
    expect(await screen.findByRole('button', { name: '收藏' })).toHaveAttribute('aria-pressed', 'false')
    await act(() => router.navigate('/articles/guide'))
    expect(await screen.findByRole('button', { name: '已收藏' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '已加入稍后读' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '阅读设置' }))
    await user.click(screen.getByRole('button', { name: '清除本机阅读数据' }))
    await user.click(screen.getByRole('button', { name: '确认清除' }))
    expect(screen.getByRole('button', { name: '收藏' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '稍后读' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('第一段正文。')).toBeInTheDocument()
  })

  it('存储被浏览器禁用时仍可阅读并在当前页面切换收藏', async () => {
    const user = userEvent.setup()
    for (const method of ['getItem', 'setItem']) {
      const original = Storage.prototype[method]
      vi.spyOn(Storage.prototype, method).mockImplementation(function (key, ...args) {
        if (key === 'blog_liked_articles' || key === 'my-blog_token') return original.call(this, key, ...args)
        throw new DOMException('无法读写', 'SecurityError')
      })
    }
    openArticle(() => success(article))
    expect(await screen.findByText('第一段正文。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '收藏' }))
    expect(screen.getByRole('button', { name: '已收藏' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '已收藏' }))
  })

  it('阅读设置可调整显示、用 Esc 退出专注模式，显示真实更新时间', async () => {
    const user = userEvent.setup()
    openArticle(() => success({ ...article, updated_at: '2026-03-02T10:00:00Z' }))
    expect(await screen.findByText(/更新于/)).toHaveTextContent(/2026年03月02日/)
    await user.click(screen.getByRole('button', { name: '阅读设置' }))
    await user.click(screen.getByRole('button', { name: '增大字号' }))
    expect(screen.getByText('18 px')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '宽版' }))
    expect(screen.getByRole('button', { name: '宽版' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '专注阅读' }))
    expect(screen.getByRole('button', { name: '退出专注' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: '退出专注' })).not.toBeInTheDocument()
  })

  it('搜索编号包含隐藏的首标题，复制和直接打开使用同一中文章节链接', async () => {
    const user = userEvent.setup()
    const content = '# 写作指南\n\n## 步骤\n\n###### 步骤\n\n## 尾声'
    const router = openArticle(() => success({ ...article, content }), '#section-2')
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H6'))
    const links = screen.getAllByRole('link', { name: '步骤' })
    await waitFor(() => expect(links[1]).toHaveAttribute('aria-current', 'location'))
    await user.click(screen.getAllByRole('button', { name: '复制章节链接：步骤' })[1])
    expect(decodeURI(await navigator.clipboard.readText())).toMatch(/\/articles\/guide#步骤-1$/)
    await user.click(links[0])
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    expect(decodeURI(router.state.location.hash)).toBe('#步骤')
    await act(() => router.navigate('/articles/guide#' + encodeURIComponent('步骤-1')))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H6'))
    await user.click(screen.getByRole('button', { name: '折叠目录' }))
    expect(screen.queryByRole('link', { name: '尾声' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '展开目录' }))
    expect(screen.getByRole('link', { name: '尾声' })).toBeInTheDocument()
    await act(() => router.navigate('/articles/guide#section-0'))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H1'))
  })

  it('复制高亮代码的原文，图片可键盘打开、缩放和关闭', async () => {
    const user = userEvent.setup()
    const content = '```js\nconst ok = x < 3 && y > 1\n```\n\n![图示](/public/test.png)'
    openArticle(() => success({ ...article, content }))
    await user.click(await screen.findByRole('button', { name: '复制代码' }))
    expect(await navigator.clipboard.readText()).toBe('const ok = x < 3 && y > 1')
    const image = screen.getByRole('button', { name: '放大图片：图示' })
    act(() => image.focus())
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: '图片预览' })
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', '/public/test.png')
    await user.click(within(dialog).getByRole('button', { name: '放大' }))
    expect(within(dialog).getByText('125%')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(image).toHaveFocus()
  })

  it('首帧滚动后立即离开也保存已读位置', async () => {
    const router = openArticle(path => success({
      ...article, title: path.endsWith('/next') ? '下一篇' : article.title,
    }))
    const content = (await screen.findByText('第一段正文。')).closest('.article-content')
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: -840, height: 2400 })
    // 页面隐藏时浏览器可能暂停绘制，不能依赖下一帧或 300ms 定时器。
    fireEvent.scroll(window)
    fireEvent(window, new Event('pagehide'))
    expect(readPosition('guide')?.fraction).toBeGreaterThan(0.4)
    await act(() => router.navigate('/articles/next'))
    await screen.findByRole('heading', { name: '下一篇' })
  })

  it('滚动时同步进度，再次打开可续读，但章节链接优先', async () => {
    const user = userEvent.setup()
    const content = '## 正文\n\n这一段正文。'
    const router = openArticle((path) => success({
      ...article, id: path.split('/').pop(), title: path.endsWith('/next') ? '下一篇' : article.title, content,
    }))
    const rect = HTMLElement.prototype.getBoundingClientRect
    let top = 300
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.classList.contains('article-content')) {
        return { top, bottom: top + 2400, height: 2400 }
      }
      return rect.call(this)
    })
    let destination = null
    vi.stubGlobal('scrollTo', (options) => { destination = options.top })
    const progress = await screen.findByRole('progressbar', { name: '阅读进度' })
    top = -840
    fireEvent.scroll(window)
    await waitFor(() => expect(Number(progress.getAttribute('aria-valuenow'))).toBeGreaterThan(40))
    await act(() => router.navigate('/articles/next'))
    await screen.findByRole('heading', { name: '下一篇' })
    expect(readPosition('guide')?.fraction).toBeGreaterThan(0.4)
    top = 300
    await act(() => router.navigate('/articles/guide'))
    await user.click(await screen.findByRole('button', { name: /继续阅读/ }))
    await waitFor(() => expect(destination).toBeGreaterThan(900))
    await act(() => router.navigate('/articles/next'))
    await screen.findByRole('heading', { name: '下一篇' })
    await act(() => router.navigate('/articles/guide#section-0'))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    expect(screen.queryByRole('button', { name: /继续阅读/ })).not.toBeInTheDocument()
  })

  it('切换主题时按原源码重绘图表，保留已定位的标题', async () => {
    const content = '## 流程\n\n```mermaid\ngraph TD\nA --> B\n```'
    openArticle(() => success({ ...article, content }), '#section-0')
    await screen.findByRole('img', { name: /default graph TD/ })
    const heading = screen.getByRole('heading', { name: '流程' })
    fireEvent(window, new StorageEvent('storage', { key: 'siabao-theme', newValue: 'dark' }))
    expect(await screen.findByRole('img', { name: /dark graph TD/ })).toBeInTheDocument()
    expect(heading).toHaveFocus()
    fireEvent(window, new StorageEvent('storage', { key: 'siabao-theme', newValue: 'light' }))
  })
})
