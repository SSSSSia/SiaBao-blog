import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import Header from '../layout/Header'
import Footer from '../layout/Footer'
import SearchField from './SearchField'
import { articleApi } from '../../api/articles'
import { rememberSearch, recentSearches, articleMatchPath } from '../../utils/searchHistory'

function RoutePath() {
  const { pathname, search, hash } = useLocation()
  return <output>{pathname}{search}{hash}</output>
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const change = (el, value) => fireEvent.change(el, { target: { value } })
const press = (el, key, extra = {}) => fireEvent.keyDown(el, { key, ...extra })
const delay = () => act(() => vi.advanceTimersByTimeAsync(350))

it('输入法选词不触发搜索，结束后防抖，清除立即生效', async () => {
  const onSearch = vi.fn()
  render(<SearchField query='' onSearch={onSearch} />)
  const input = screen.getByRole('combobox', { name: '搜索文章' })
  fireEvent.compositionStart(input)
  change(input, 'xing')
  press(input, 'Enter')
  await delay()
  expect(onSearch).not.toHaveBeenCalled()
  change(input, '星图')
  fireEvent.compositionEnd(input)
  await delay()
  expect(onSearch).toHaveBeenCalledWith('星图', { replace: true })
  fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
  expect(onSearch).toHaveBeenLastCalledWith('', { replace: false })
  expect(recentSearches()).toEqual([])
})

it('最近搜索去重、限量，可用方向键回车选中和一键清空', () => {
  for (let i = 0; i < 10; i++) rememberSearch('测试' + i)
  rememberSearch('  Rust  ')
  rememberSearch('rust')
  expect(recentSearches()).toHaveLength(6)
  expect(recentSearches().slice(0, 2)).toEqual(['rust', '测试9'])
  const submit = vi.fn()
  render(<SearchField query='' onSearch={submit} />)
  const input = screen.getByRole('combobox', { name: '搜索文章' })
  fireEvent.focus(input)
  press(input, 'ArrowDown')
  press(input, 'Enter')
  expect(submit).toHaveBeenCalledWith('rust', { replace: false })
  fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(input).toHaveFocus()
  press(input, 'ArrowDown')
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '清空最近搜索' }))
  expect(recentSearches()).toEqual([])
})

it('Ctrl+K 唤起搜索，忽略迟到结果，按文本高亮并用键盘定位首节', async () => {
  let finishOld
  const api = vi.spyOn(articleApi, 'search')
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
    .mockResolvedValue({ articles: [{ id: 'aid', title: '格式', match_heading_index: 0,
      match_excerpt: '<img src=x> [Parquet]' }], total: 1 })
  render(<MemoryRouter><Header /><RoutePath /></MemoryRouter>)
  press(document, 'k', { ctrlKey: true })
  const input = screen.getByRole('combobox', { name: '搜索文章' })
  expect(input.closest('header')).toBeNull()
  expect(input).toHaveFocus()
  change(input, 'old')
  await delay()
  change(input, '[parquet]')
  await delay()
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ q: '[parquet]', status: 'published' }))
  await act(async () => finishOld({ articles: [{ id: 'old', title: '迟到结果' }], total: 1 }))
  expect(screen.queryByText('迟到结果')).toBeNull()
  expect(document.querySelector('mark')).toHaveTextContent('[Parquet]')
  expect(document.querySelector('img')).toBeNull()
  press(input, 'ArrowDown')
  press(input, 'Enter')
  expect(screen.getByText('/articles/aid#section-0')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(recentSearches()).toEqual(['[parquet]'])
  expect(articleMatchPath({ id: 'aid', match_heading_index: null })).toBe('/articles/aid')
})

it('Cmd+K、Esc 恢复焦点，禁用存储后仍可跳转搜索结果', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('禁用存储') })
  render(<MemoryRouter><Header /><RoutePath /></MemoryRouter>)
  const button = screen.getByRole('button', { name: '全站搜索' })
  button.focus()
  press(document, 'k', { metaKey: true })
  press(screen.getByRole('combobox', { name: '搜索文章' }), 'Escape')
  expect(button).toHaveFocus()
  fireEvent.click(button)
  const input = screen.getByRole('combobox', { name: '搜索文章' })
  change(input, 'abc&d')
  press(input, 'Enter')
  expect(screen.getByText('/search?q=abc%26d')).toBeInTheDocument()
})

it('搜索旁用单个图标直接切换颜色，页脚可恢复跟随系统', () => {
  render(<MemoryRouter><Header /><Footer /></MemoryRouter>)
  const theme = screen.getByRole('button', { name: '切换到深色模式' })
  expect(theme).toHaveTextContent(/^$/)
  expect(theme.querySelector('svg')).toBeInTheDocument()
  expect(theme).not.toHaveAttribute('aria-haspopup')
  expect(screen.getByRole('button', { name: '全站搜索' })).toHaveTextContent(/^$/)
  fireEvent.click(theme)
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('siabao-theme')).toBe('dark')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '切换到浅色模式' }))
  expect(document.documentElement.dataset.theme).toBe('light')
  fireEvent.click(screen.getByRole('button', { name: '跟随系统' }))
  expect(localStorage.getItem('siabao-theme')).toBe('system')
})

it('专注阅读隐藏页头时仍能搜索，Esc 只关闭最上层的弹窗', () => {
  render(<MemoryRouter><Header /></MemoryRouter>)
  screen.getByRole('banner').style.display = 'none'
  press(document, 'k', { ctrlKey: true })
  const dialog = screen.getByRole('dialog')
  const escape = vi.fn()
  document.addEventListener('keydown', escape)
  try {
    expect(dialog).toBeVisible()
    press(screen.getByRole('combobox', { name: '搜索文章' }), 'Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(escape).not.toHaveBeenCalled()
  } finally {
    document.removeEventListener('keydown', escape)
  }
})
