import { act, renderHook } from '@testing-library/react'
import { useTheme } from './useTheme'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

it('默认跟随系统，可手动固定浅色或深色，再切回系统，跨标签同步', () => {
  const media = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal('matchMedia', () => media)
  const { result } = renderHook(() => useTheme())
  expect(result.current).toMatchObject({ preference: 'system', theme: 'dark' })
  expect(document.documentElement.dataset.theme).toBe('dark')
  act(() => result.current.setPreference('light'))
  expect(localStorage.getItem('siabao-theme')).toBe('light')
  expect(result.current.theme).toBe('light')
  act(() => result.current.setPreference('dark'))
  act(() => { media.matches = false; media.dispatchEvent(new Event('change')) })
  expect(result.current.theme).toBe('dark')
  act(() => result.current.setPreference('system'))
  expect(result.current.theme).toBe('light')
  act(() => { media.matches = true; media.dispatchEvent(new Event('change')) })
  expect(result.current.theme).toBe('dark')
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'siabao-theme', newValue: 'light' })))
  expect(result.current.theme).toBe('light')
})

it('存储关闭时切换仍在本次阅读中生效', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error() })
  const { result } = renderHook(() => useTheme())
  act(() => result.current.setPreference('dark'))
  expect(document.documentElement.dataset.theme).toBe('dark')
  act(() => result.current.setPreference('system'))
})
