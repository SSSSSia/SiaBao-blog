import { render, screen } from '@testing-library/react'
import App from './App'

afterEach(() => vi.unstubAllGlobals())

describe('App 路由', () => {
  it('访问根路径时加载首页并提供文章列表入口', async () => {
    window.history.replaceState(null, '', '/')
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal('fetch', async (url) => {
      const path = url.split('?')[0]
      if (path === '/api/articles') {
        return Response.json({
          code: '200',
          message: 'ok',
          data: { articles: [], total: 0, page: 1, page_size: 1000 },
        })
      }
      if (path === '/api/site/config') {
        return Response.json({
          code: '200',
          message: 'ok',
          data: { featured_article_ids: [], recent_articles_count: 6 },
        })
      }
      throw new Error(`未预期的请求 ${url}`)
    })

    render(<App />)

    const title = await screen.findByRole('heading', { name: /SiaBao 的个人博客/ }, { timeout: 3000 })
    expect(title).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '浏览全部文章' })).toHaveAttribute('href', '/articles')
  })
})
