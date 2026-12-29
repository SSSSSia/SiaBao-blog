import { act, fireEvent, renderHook } from '@testing-library/react'
import {
  clearReadingHistory, readPosition, recentReading, savePosition, seriesProgress, setArticleRead, useReadingHistory,
} from './readingLibrary'

const articles = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
const key = 'siabao.reading.history'
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('从 V1.2 进度恢复，统计专栏已读并优先继续最近读到的文章', () => {
  localStorage.setItem(key, JSON.stringify({ a: { fraction: 0.4 } }))
  const { result } = renderHook(() => useReadingHistory())
  expect(readPosition('a').fraction).toBe(0.4)
  expect(recentReading(articles, result.current)).toBe(articles[0])
  vi.spyOn(Date, 'now').mockReturnValueOnce(1).mockReturnValueOnce(2).mockReturnValue(3)
  act(() => {
    savePosition('b', { fraction: 0.3 })
    savePosition('c', { fraction: 0.5 })
    savePosition('offline', { fraction: 0.9 })
    setArticleRead('a', true)
  })
  expect(recentReading(articles, result.current)).toBe(articles[2])
  expect(readPosition('a')).toBeNull()
  expect(seriesProgress({ articles }, result.current)).toEqual({
    read: 1, total: 3, percent: 33, next: articles[2],
  })
  act(() => {
    setArticleRead('b', true)
    setArticleRead('c', true)
    savePosition('b', { fraction: 0.25 })
  })
  expect(seriesProgress({ articles }, result.current)).toEqual({
    read: 3, total: 3, percent: 100, next: null,
  })
  act(() => setArticleRead('a', false))
  expect(seriesProgress({ articles }, result.current).next).toBe(articles[0])
  act(() => { clearReadingHistory() })
  expect(result.current.size).toBe(0)
})

it('忽略损坏记录，响应其他标签页的完成状态与清除操作', () => {
  localStorage.setItem(key, '{"a":null,"c":{"fraction":-1}}')
  const { result } = renderHook(() => useReadingHistory())
  expect(result.current.size).toBe(0)
  localStorage.setItem(key, JSON.stringify({ b: { completed: true, fraction: 1 } }))
  fireEvent(window, new StorageEvent('storage', { key }))
  expect(result.current.get('b').completed).toBe(true)
  localStorage.clear()
  fireEvent(window, new StorageEvent('storage'))
  expect(result.current.size).toBe(0)
})

it('存储被禁用时仍可标为已读和手动清除', () => {
  const { result } = renderHook(() => useReadingHistory())
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('禁止存储') })
  act(() => { expect(setArticleRead('a', true)).toBe(false) })
  expect(result.current.get('a').completed).toBe(true)
  act(() => { clearReadingHistory() })
  expect(result.current.size).toBe(0)
})
