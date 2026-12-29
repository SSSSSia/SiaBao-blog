import { fireEvent, render, screen } from '@testing-library/react'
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
