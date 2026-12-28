import { Suspense } from 'react'
import { render, screen } from '@testing-library/react'
import { retryLazy, reloadFailedChunk } from './retryLazy'

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

it('禁止会话存储仍可加载懒路由', async () => {
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('禁用存储') })
  expect(reloadFailedChunk('Failed to fetch dynamically imported module')).toBe(false)
  const Page = retryLazy(async () => ({ default: () => <p>可以阅读</p> }))
  render(<Suspense><Page /></Suspense>)
  expect(await screen.findByText('可以阅读')).toBeInTheDocument()
})

it('仅对动态导入失败自动恢复，10 秒内不重复刷新', () => {
  const refresh = vi.fn()
  vi.stubGlobal('window', { location: { reload: refresh } })
  try {
    expect(reloadFailedChunk('Network error')).toBe(false)
    expect(reloadFailedChunk('Failed to fetch dynamically imported module')).toBe(true)
    expect(reloadFailedChunk('Failed to fetch dynamically imported module')).toBe(false)
    expect(refresh).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
