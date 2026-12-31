import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import ArticleDetail from './index'
import { ReadingResume } from './ReadingControls'
import { seriesApi } from '../../api/series'
import { readPosition, savePosition, setArticleRead } from '../../utils/readingLibrary'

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

// 阅读工具是有文字的原生按钮，直接按文案定位，避免每次点击都计算整页按钮的可访问名称。
function readingButton(name) {
  const button = screen.getByText(name, { selector: 'button' })
  expect(button).toHaveAccessibleName(name)
  return button
}

function openArticle(getDetail, hash = '', recordView = () => success({ views: 8 })) {
  vi.stubGlobal('fetch', async (url) => {
    const path = url.split('?')[0]
    if (path === '/api/series') return success([])
    if (path.startsWith('/api/series/links/')) return success({ incoming: [], outgoing: [] })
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
  it('可读链接和旧链接共享收藏 ID、标题、分享地址及章节锚点，离开后清除文章元数据', async () => {
    const path = '/posts/' + encodeURIComponent('我的文章')
    const row = { ...article, public_path: path, slug: '我的文章', content: '## 步骤\n\n今天的正文' }
    const calls = []
    vi.stubGlobal('fetch', async url => {
      const target = url.split('?')[0]
      calls.push(target)
      if (target === '/api/articles') return success({ articles: [row], total: 1 })
      if (target === '/api/articles/guide') return success(row)
      if (target.endsWith('/views')) return success({ views: 1 })
      return success([])
    })
    const router = createMemoryRouter([
      { path: '/articles/:id', element: <ArticleDetail /> },
      { path: '/posts/:slug', element: <ArticleDetail /> },
      { path: '/', element: <div>首页</div> },
    ], { initialEntries: [path + '?series=notes#section-0'] })
    render(<RouterProvider router={router} />)
    await screen.findByText('今天的正文')
    expect(document.title).toContain('写作指南')
    expect(document.querySelector('link[rel="canonical"]').href).toBe(location.origin + path)
    expect(calls.filter(target => target === '/api/articles')).toHaveLength(1)
    expect(calls).toContain('/api/articles/guide/views')
    expect(screen.queryByRole('link', { name: /RSS/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/SSSSSia')
    expect(screen.getByRole('link', { name: 'Gitee' })).toHaveAttribute('href', 'https://gitee.com/sssssia')
    fireEvent.click(readingButton('收藏'))
    await act(() => router.navigate('/articles/guide?series=notes#section-0'))
    await screen.findByText('今天的正文')
    expect(readingButton('已收藏')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTitle('分享文章'))
    expect(screen.getByDisplayValue(location.origin + path + '#section-0')).toBeInTheDocument()
    await act(() => router.navigate('/'))
    expect(document.title).toBe("SiaBao's Blog")
    expect(document.querySelector('link[rel="canonical"]')).toBeNull()
  })

  it('直达静态文章后在详情接口返回前退出，不遗留文章预览', async () => {
    const link = document.createElement('link')
    link.setAttribute('data-public', '')
    link.rel = 'canonical'
    link.href = 'https://www.siabao.top/posts/guide'
    document.head.append(link)
    document.title = "旧正文 · SiaBao's Blog"
    try {
      vi.stubGlobal('fetch', () => new Promise(() => {}))
      const router = createMemoryRouter([
        { path: '/articles/:id', element: <ArticleDetail /> },
        { path: '/', element: <div>首页</div> },
      ], { initialEntries: ['/articles/guide'] })
      render(<RouterProvider router={router} />)
      await act(() => router.navigate('/'))
      expect(link.isConnected).toBe(false)
      expect(document.title).toBe("SiaBao's Blog")
    } finally {
      link.remove()
      document.title = "SiaBao's Blog"
    }
  })

  it('未知标识不会作为文章 ID 请求，避免打开同名草稿', async () => {
    const requests = []
    vi.stubGlobal('fetch', async url => {
      requests.push(url.split('?')[0])
      return success({ articles: [], total: 0 })
    })
    const router = createMemoryRouter([{ path: '/posts/:slug', element: <ArticleDetail /> }],
      { initialEntries: ['/posts/missing'] })
    render(<RouterProvider router={router} />)
    expect(await screen.findByText(/文章不存在/)).toBeInTheDocument()
    expect(requests).toEqual(['/api/articles'])
  })

  it('多专栏文章保留所选专栏与编号，上一篇、下一篇跳过草稿', async () => {
    const first = { ...article, id: 'first', title: '第一讲' }
    const last = { ...article, id: 'last', title: '第三讲' }
    vi.spyOn(seriesApi, 'list').mockResolvedValue([
      { title: '基础', slug: 'base', articles: [article, first] },
      { title: '实战', slug: 'labs', articles: [first, { ...first, status: 'draft', id: 'd' }, article, last] },
    ])
    const router = openArticle((path) => success(path.endsWith('/last') ? last : article), '?series=labs')
    const nav = within(await screen.findByRole('navigation', { name: '专栏导航' }))
    expect(nav.getByText('第 2 / 3 篇')).toBeInTheDocument()
    expect(nav.getByRole('link', { name: /实战/ })).toHaveAttribute('href', '/series/labs')
    expect(nav.getByRole('link', { name: /上一篇/ })).toHaveAttribute('href', '/articles/first?series=labs')
    expect(nav.getByRole('link', { name: /下一篇/ })).toHaveAttribute('href', '/articles/last?series=labs')
    expect(nav.getByRole('link', { name: /基础/ })).toHaveAttribute('href', '/articles/guide?series=base')
    await act(() => router.navigate('/articles/last?series=labs'))
    expect(await screen.findByText('第 3 / 3 篇')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /下一篇/ })).toBeNull()
  })

  it('展示可访问的双向引用与知识图谱入口，已下线的站内链接退化为纯文本', async () => {
    vi.spyOn(seriesApi, 'links').mockResolvedValue({
      incoming: [{ ...article, id: 'c', title: '初学手册' }],
      outgoing: [{ ...article, id: 'a', title: '参考手册' }, { ...article, id: 'b', title: '内部草稿', status: 'draft' }],
    })
    const content = '[原文](/articles/a#part) [失效](/articles/b) [本站](/articles/guide#part) [外站](https://example.org/articles/b)'
    openArticle(() => success({ ...article, content }))
    expect(await screen.findByText('参考手册', { selector: 'a' }, { timeout: 3000 })).toHaveAttribute('href', '/articles/a')
    expect(screen.getByText('初学手册', { selector: 'a' })).toHaveAttribute('href', '/articles/c')
    expect(screen.getByRole('link', { name: '原文' })).toHaveAttribute('href', '/articles/a#part')
    expect(screen.getByRole('link', { name: '外站' })).toHaveAttribute('href', 'https://example.org/articles/b')
    expect(screen.getByRole('link', { name: '本站' })).toHaveAttribute('href', '/articles/guide#part')
    expect(screen.queryByRole('link', { name: '失效' })).toBeNull()
    expect(screen.getByText(/失效/)).toBeInTheDocument()
    expect(screen.queryByText('内部草稿')).toBeNull()
    const graph = within(screen.getByRole('navigation', { name: '文章相关概念' }))
    expect(graph.getByRole('link', { name: '写作' })).toHaveAttribute('href', '/explore?select=tag%3A%E5%86%99%E4%BD%9C')
  })

  it.each([true, false])('仅手动关闭续读条时折叠，允许动效为 %s', (allowMotion) => {
    const onContinue = vi.fn()
    const onDismiss = vi.fn()
    const motion = {}
    const { container } = render(
      <ReadingResume position={{ fraction: 0.4 }} onContinue={onContinue} onDismiss={onDismiss} />,
    )
    const banner = container.querySelector('.reading-resume')
    banner.animate = vi.fn(() => motion)
    vi.stubGlobal('matchMedia', () => ({ matches: allowMotion }))
    fireEvent.click(screen.getByRole('button', { name: /继续阅读/ }))
    expect(onContinue).toHaveBeenCalledOnce()
    expect(banner.animate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '关闭续读提示' }))
    if (allowMotion) {
      expect(banner.inert).toBe(true)
      expect(onDismiss).not.toHaveBeenCalled()
      motion.onfinish()
    } else {
      expect(banner.animate).not.toHaveBeenCalled()
    }
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('读至正文末尾自动标为已读，移除旧续读提示，可手动恢复为未读', async () => {
    savePosition('guide', { fraction: 0.45 })
    const details = vi.fn(() => success(article))
    openArticle(details)
    await screen.findByText(/继续阅读/)
    const content = screen.getByText('第一段正文。').closest('.article-content')
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: -1800, height: 2400 })
    fireEvent.scroll(window)
    fireEvent(window, new Event('pagehide'))
    fireEvent.click(await screen.findByRole('button', { name: /标为未读/ }))
    // 在文末继续浏览引用或相关推荐，不能立刻覆盖手动选择。
    fireEvent.scroll(window)
    fireEvent(window, new Event('pagehide'))
    expect(screen.getByRole('button', { name: /标为已读/ })).toBeInTheDocument()
    expect(screen.queryByText(/继续阅读/)).toBeNull()
    expect(readPosition('guide')).toBeNull()
    expect(details.mock.calls.filter(([url]) => url === '/api/articles/activity')).toHaveLength(1)
  })

  it('专栏与引用不可用时文章照常阅读', async () => {
    vi.spyOn(seriesApi, 'list').mockRejectedValue(new Error('专栏失败'))
    vi.spyOn(seriesApi, 'links').mockRejectedValue(new Error('引用失败'))
    openArticle(() => success(article), '?series=missing')
    await screen.findByText('第一段正文。')
    expect(screen.queryByRole('navigation', { name: '专栏导航' })).toBeNull()
    expect(screen.queryByText(/文章加载失败/)).toBeNull()
  })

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

    expect(screen.queryByRole('progressbar', { name: '阅读进度' })).toBeNull()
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

  it('分享弹窗复制当前链接，关闭时锁定背景，淡出结束才还原焦点和滚动', async () => {
    const user = userEvent.setup()
    openArticle(() => success(article))
    const trigger = await screen.findByTitle('分享文章')
    await user.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '分享文章' })
    await user.click(within(dialog).getByRole('button', { name: '复制' }))
    expect(await navigator.clipboard.readText()).toBe(location.origin + '/articles/guide')
    let finish
    const finished = new Promise(resolve => { finish = resolve })
    dialog.getAnimations = () => [{ transitionProperty: 'opacity', finished }]
    await user.keyboard('{Escape}')
    expect(dialog).toHaveAttribute('inert')
    expect(document.body.style.overflow).toBe('hidden')
    await act(async () => finish())
    expect(dialog).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe('')
    expect(trigger).toHaveFocus()
  })

  it('文章操作保留完整的点赞数、选中状态和分享关闭入口', async () => {
    const user = userEvent.setup()
    openArticle((path) => path.endsWith('/like')
      ? success({ likes: 1000 })
      : success({ ...article, stats: { ...article.stats, likes: 999 } }))

    const actions = within(await screen.findByRole('group', { name: '文章操作' }))
    const like = actions.getByRole('button', { name: '点赞 (999)', pressed: false })
    await user.click(like)
    expect(like).toHaveAccessibleName('已点赞 (1000)')
    expect(within(like).getByText('点赞 1000')).toBeInTheDocument()
    expect(like).toHaveAttribute('aria-pressed', 'true')
    await user.click(actions.getByRole('button', { name: '稍后读' }))
    expect(actions.getByRole('button', { name: '已加入稍后读', pressed: true })).toBeInTheDocument()
    await user.click(actions.getByRole('button', { name: '分享' }))
    expect(screen.getByRole('textbox', { name: '文章链接' })).toHaveValue(location.origin + '/articles/guide')
    await user.click(screen.getByRole('button', { name: '关闭分享' }))
    expect(screen.queryByRole('textbox', { name: '文章链接' })).not.toBeInTheDocument()
    await user.click(like)
    expect(like).toHaveAccessibleName('点赞 (999)')
    expect(like).toHaveAttribute('aria-pressed', 'false')
  })

  it('收藏与稍后读各自保存，清除后仍可正常阅读', async () => {
    const user = userEvent.setup()
    const router = openArticle((path) => success({ ...article, id: path.split('/').pop() }))
    await user.click(await screen.findByText('收藏', { selector: 'button' }))
    await user.click(screen.getByRole('button', { name: '稍后读' }))
    await act(() => router.navigate('/articles/next'))
    expect(await screen.findByText('收藏', { selector: 'button' })).toHaveAttribute('aria-pressed', 'false')
    await act(() => router.navigate('/articles/guide'))
    expect(await screen.findByText('已收藏', { selector: 'button' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '已加入稍后读' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(readingButton('阅读设置'))
    await user.click(readingButton('清除本机阅读数据'))
    await user.click(readingButton('确认清除'))
    expect(readingButton('收藏')).toHaveAttribute('aria-pressed', 'false')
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
    await user.click(readingButton('收藏'))
    expect(readingButton('已收藏')).toHaveAttribute('aria-pressed', 'true')
    await user.click(readingButton('已收藏'))
  })

  it('清除阅读数据先聚焦取消，返回后保留阅读偏好和键盘焦点', async () => {
    const user = userEvent.setup()
    openArticle(() => success(article))
    await screen.findByText('第一段正文。')
    await user.click(readingButton('阅读设置'))
    await user.click(readingButton('宽版'))
    await user.click(readingButton('清除本机阅读数据'))
    expect(readingButton('取消')).toHaveFocus()
    expect(readingButton('确认清除')).toHaveAccessibleDescription(/本浏览器全部收藏/)
    const warning = screen.getByText(/将清除本浏览器全部收藏/).closest('.reading-clear-warning')
    expect(warning).not.toHaveAttribute('inert')
    await user.keyboard('{Enter}')
    expect(warning).toHaveAttribute('inert')
    expect(readingButton('清除本机阅读数据')).toHaveFocus()
    expect(readingButton('宽版')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('确认清除')).not.toBeInTheDocument()
  })

  it('阅读设置可调整显示、用 Esc 退出专注模式，显示真实更新时间', async () => {
    const user = userEvent.setup()
    openArticle(() => success({ ...article, updated_at: '2026-03-02T10:00:00Z' }))
    expect(await screen.findByText(/更新于/)).toHaveTextContent(/2026年03月02日/)
    await user.click(readingButton('阅读设置'))
    await user.click(screen.getByLabelText('增大字号', { selector: 'button' }))
    expect(screen.getByText('18 px')).toBeInTheDocument()
    const panel = screen.getByRole('region', { name: '阅读设置' })
    const marker = panel.querySelector('.selection-indicator')
    expect(marker).toBeVisible()
    await user.click(readingButton('宽版'))
    expect(panel.querySelector('.selection-indicator')).toBe(marker)
    expect(readingButton('宽版')).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Escape}')
    expect(panel).toHaveAttribute('inert')
    expect(readingButton('阅读设置')).toHaveFocus()
    await user.click(readingButton('阅读设置'))
    expect(panel).not.toHaveAttribute('inert')
    await user.click(readingButton('专注阅读'))
    expect(readingButton('退出专注')).toBeInTheDocument()
    expect(readingButton('阅读设置')).toHaveFocus()
    expect(document.querySelector('.reading-extras')).toHaveAttribute('inert')
    await user.click(readingButton('阅读设置'))
    await user.click(screen.getByLabelText('减小字号', { selector: 'button' }))
    expect(screen.getByText('17 px')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(readingButton('退出专注')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByText('退出专注', { selector: 'button' })).not.toBeInTheDocument()
    expect(document.querySelector('.reading-extras')).not.toHaveAttribute('inert')
    expect(readingButton('阅读设置')).toHaveFocus()
  })

  it('长文只动画正文缩放，连续改字号清理上次动画，减少动态效果时直接落位', async () => {
    openArticle(() => success({ ...article, content: '## 长文示例\n\n' + '正文。'.repeat(17000) }))
    const body = (await screen.findByText('长文示例', { selector: 'h2' })).closest('.article-content')
    expect(body.closest('.article-detail-page')).toHaveAttribute('data-long-article')
    const cancel = vi.fn()
    body.animate = vi.fn(() => ({ cancel }))
    let motion = true
    vi.stubGlobal('matchMedia', query => ({ matches: motion && query.includes('no-preference') }))
    fireEvent.click(readingButton('阅读设置'))
    fireEvent.click(readingButton('专注阅读'))
    fireEvent.click(readingButton('阅读设置'))
    const resize = label => fireEvent.click(screen.getByLabelText(label, { selector: 'button' }))
    resize('增大字号')
    resize('减小字号')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.animate.mock.calls.map(([frames]) => frames[0].transform)).toEqual(['scale(0.96)', 'scale(1.04)'])
    motion = false
    resize('增大字号')
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(body.animate).toHaveBeenCalledTimes(2)
    expect(screen.getByText('18 px')).toBeInTheDocument()
  })

  it('专注中改字号按当前偏差跟随同一行，手动滚动后立即交还定位', async () => {
    openArticle(() => success({ ...article, content: '## 段落\n\n第一段正文。' }))
    const paragraph = await screen.findByText('第一段正文。', { selector: 'p' })
    const body = paragraph.closest('.article-content')
    const page = body.closest('.article-detail-page')
    fireEvent.click(readingButton('阅读设置'))
    fireEvent.click(readingButton('专注阅读'))
    expect(screen.getByLabelText('文章目录')).toHaveAttribute('inert')
    fireEvent.click(readingButton('阅读设置'))
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    page.getAnimations = vi.fn().mockReturnValueOnce([{ transitionProperty: '--reading-size' }]).mockReturnValue([])
    body.getBoundingClientRect = () => ({ left: 0, top: -500, bottom: 1800, height: 2300 })
    const tops = [100, 118, 103, 100, 150]
    paragraph.getBoundingClientRect = () => ({ top: tops.shift() })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => paragraph })
    try {
      fireEvent.click(screen.getByLabelText('增大字号', { selector: 'button' }))
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2))
      expect(scroll.mock.calls.map(([options]) => options.top)).toEqual([18, 3])
      fireEvent.click(screen.getByLabelText('减小字号', { selector: 'button' }))
      fireEvent.wheel(window)
      await act(() => new Promise(requestAnimationFrame))
      expect(scroll).toHaveBeenCalledTimes(2)
    } finally {
      delete document.elementFromPoint
    }
  })

  it('目录点击平滑定位且不逐条闪回，重复点击、减少动态效果与直接打开仍可准确定位', async () => {
    let reduce = false
    vi.stubGlobal('matchMedia', query => ({ matches: reduce && query.includes('reduced-motion') }))
    const content = '## 开头\n\n## 中间\n\n## 终点'
    const router = openArticle(() => success({ ...article, content }), '?series=note')
    const first = await screen.findByRole('heading', { name: '开头' })
    const last = screen.getByRole('heading', { name: '终点' })
    const link = screen.getByRole('link', { name: '终点' })
    const root = first.closest('.article-content')
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ top: -200, height: 4000 })
    vi.spyOn(last, 'getBoundingClientRect').mockReturnValue({ top: 1500 })
    first.scrollIntoView = vi.fn()
    last.scrollIntoView = vi.fn()
    fireEvent.click(link)
    await waitFor(() => expect(last.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' }))
    expect(last).toHaveFocus()
    expect(router.state.historyAction).toBe('REPLACE')
    expect(router.state.location.search).toBe('?series=note')
    fireEvent.scroll(window)
    const progress = screen.getByRole('progressbar', { name: '阅读进度' })
    await waitFor(() => expect(Number(progress.getAttribute('aria-valuenow'))).toBeGreaterThan(0))
    expect(link).toHaveAttribute('aria-current', 'location')
    fireEvent.wheel(window)
    fireEvent.scroll(window)
    await waitFor(() => expect(screen.getByRole('link', { name: '中间' })).toHaveAttribute('aria-current', 'location'))
    reduce = true
    fireEvent.click(link)
    await waitFor(() => expect(last.scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'instant' }))
    reduce = false
    await act(() => router.navigate('/articles/guide#' + encodeURIComponent('开头')))
    await waitFor(() => expect(first.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' }))
  })

  it('搜索编号包含隐藏的首标题，复制和直接打开使用同一中文章节链接', async () => {
    const user = userEvent.setup()
    const content = '# 写作指南\n\n## 步骤\n\n###### 步骤\n\n## 尾声'
    const router = openArticle(() => success({ ...article, content }), '#section-2')
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H6'))
    const outline = within(screen.getByLabelText('文章目录'))
    const links = outline.getAllByRole('link', { name: '步骤' })
    await waitFor(() => expect(links[1]).toHaveAttribute('aria-current', 'location'))
    await user.click(outline.getAllByLabelText('复制章节链接：步骤')[1])
    expect(decodeURI(await navigator.clipboard.readText())).toMatch(/\/articles\/guide#步骤-1$/)
    await user.click(links[0])
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    expect(decodeURI(router.state.location.hash)).toBe('#步骤')
    await act(() => router.navigate('/articles/guide#' + encodeURIComponent('步骤-1')))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H6'))
    await user.click(outline.getByLabelText('折叠目录'))
    expect(outline.queryByRole('link', { name: '尾声' })).not.toBeInTheDocument()
    await user.click(outline.getByLabelText('展开目录'))
    expect(outline.getByRole('link', { name: '尾声' })).toBeInTheDocument()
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

  it('首页继续阅读直接按正文位置恢复一次，前进后退不重复执行', async () => {
    const scroll = vi.fn()
    vi.stubGlobal('scrollTo', scroll)
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.classList.contains('article-content')) return { top: 300, height: 2400 }
      return rect.call(this)
    })
    savePosition('saved', { fraction: 0.4 })
    const router = openArticle(path => success({ ...article, id: path.split('/').pop() }))
    await screen.findByText('第一段正文。')
    await act(() => router.navigate('/articles/saved', { state: { resumeReading: true } }))
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({
      top: 280 + 0.4 * (2400 - window.innerHeight + 20), behavior: 'instant',
    }))
    expect(screen.queryByText(/继续阅读/)).toBeNull()
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/articles/guide')
    await act(() => router.navigate(1))
    expect(await screen.findByText(/上次读到 40%/)).toBeInTheDocument()
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it('首页续读遇到章节链接优先定位标题，遇到已读文章不再跳转', async () => {
    const scroll = vi.fn()
    vi.stubGlobal('scrollTo', scroll)
    savePosition('saved', { fraction: 0.4 })
    setArticleRead('finished', true)
    const router = openArticle(path => success({ ...article, id: path.split('/').pop(), content: '## 概述' }))
    await screen.findByText('写作指南')
    const state = { resumeReading: true }
    await act(() => router.navigate('/articles/saved#section-0', { state }))
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    expect(screen.queryByText(/继续阅读/)).toBeNull()
    await act(() => router.navigate('/articles/finished', { state }))
    await screen.findByText(/标为未读/)
    expect(screen.queryByText(/继续阅读/)).toBeNull()
    expect(scroll).not.toHaveBeenCalled()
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
