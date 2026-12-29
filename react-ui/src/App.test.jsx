import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import Footer from './components/layout/Footer'
import App from './App'

afterEach(() => vi.unstubAllGlobals())

describe('App 路由', () => {
  it('访问根路径时加载首页并提供文章列表入口', async () => {
    window.history.replaceState(null, '', '/')
    vi.stubGlobal('scrollTo', vi.fn())
    vi.stubGlobal('fetch', async (url) => {
      const path = url.split('?')[0]
      if (path === '/api/series') return Response.json({ code: '200', data: [] })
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
    const nav = within(screen.getByRole('navigation'))
    expect(nav.getByRole('link', { name: '专栏' })).toHaveAttribute('href', '/series')
    expect(nav.getByRole('link', { name: '项目' })).toHaveAttribute('href', '/projects')
    expect(screen.getByRole('link', { name: '浏览全部文章' })).toHaveAttribute('href', '/articles')
  })
})

it('页脚的站内导航不刷新整个文档，保留内存中的阅读记录', () => {
  function Location() {
    return <output>{useLocation().pathname}</output>
  }
  render(<MemoryRouter><Footer /><Location /></MemoryRouter>)
  const footer = within(screen.getByRole('contentinfo'))
  fireEvent.click(footer.getByRole('link', { name: '文章' }))
  expect(screen.getByText('/articles')).toBeInTheDocument()
})
