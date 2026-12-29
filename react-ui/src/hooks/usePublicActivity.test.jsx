import { StrictMode } from 'react'
import { act, render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import usePublicActivity from './usePublicActivity'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function Page() {
  usePublicActivity()
  return null
}

it('不重复统计首屏、文章、后台、锚点或查询参数，只报告公开页面和连续阅读的路径', async () => {
  const send = vi.fn().mockResolvedValue(new Response())
  vi.stubGlobal('fetch', send)
  const router = createMemoryRouter([{ path: '*', element: <Page /> }])
  render(<StrictMode><RouterProvider router={router} /></StrictMode>)
  for (const page of ['/search?q=secret', '/search?q=test', '/admin/dashboard', '/posts/a?series=abc', '/posts/a#section', '/articles/b', '/other']) {
    await act(() => router.navigate(page))
  }
  expect(send.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { kind: 'page' }, { kind: 'page' }, { kind: 'jump', source: '/posts/a', target: '/articles/b' },
  ])
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe('/api/articles/activity')
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
  }
  vi.stubGlobal('navigator', { doNotTrack: '1' })
  await act(() => router.navigate('/about'))
  expect(send).toHaveBeenCalledTimes(3)
})
