import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ArticleOutline from './ArticleOutline'

const headings = [
  { id: 'start', text: '开篇', level: 1 },
  { id: 'body', text: '正文', level: 2 },
  { id: 'last', text: '需要换行的末节标题', level: 3 },
]

function outline(current) {
  return (
    <MemoryRouter initialEntries={['/articles/guide?series=rag']}>
      <ArticleOutline current={current} headings={headings} progress={40} />
    </MemoryRouter>
  )
}

function setup(reduce = false) {
  vi.stubGlobal('matchMedia', query => ({ matches: reduce && query.includes('reduced-motion') }))
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const { rerender } = render(outline(''))
  const list = screen.getByRole('list')
  const panel = list.closest('.toc-scroll')
  const rows = screen.getAllByRole('listitem')
  const offsets = [[0, 40], [40, 40], [180, 60]]
  rows.forEach((row, index) => {
    Object.defineProperties(row, {
      offsetTop: { value: offsets[index][0] },
      offsetHeight: { value: offsets[index][1] },
    })
  })
  Object.defineProperty(panel, 'clientHeight', { value: 100 })
  panel.scrollTo = vi.fn()
  rerender(outline('start'))
  return { panel, list, go: id => rerender(outline(id)) }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('高亮按实际行高移动，当前项超出可见区时仅目录平滑跟随', () => {
  const { list, panel, go } = setup()
  go('body')
  expect(list.style.getPropertyValue('--toc-y')).toBe('40px')
  expect(panel.scrollTo).not.toHaveBeenCalled()
  go('last')
  const last = screen.getByRole('link', { name: headings[2].text })
  expect(last).toHaveAttribute('aria-current', 'location')
  expect(last).toHaveAttribute('href', '/articles/guide?series=rag#last')
  expect(list.style.getPropertyValue('--toc-height')).toBe('60px')
  expect(panel.scrollTo).toHaveBeenCalledWith({ top: 160, behavior: 'smooth' })
  expect(window.scrollTo).not.toHaveBeenCalled()
  go('')
  expect(list).not.toHaveAttribute('data-tracking')
})

it('快速切回可见章节时停止上次跟随，避免旧动画将新选中项带出视野', () => {
  const { panel, go } = setup()
  go('last')
  panel.scrollTop = 22
  go('body')
  expect(panel.scrollTo).toHaveBeenLastCalledWith({ top: 22, behavior: 'instant' })
})

it('减少动态效果时直接跟随，折叠时暂停跟随且不允许聚焦隐藏链接', () => {
  const { panel, go } = setup(true)
  go('last')
  expect(panel.scrollTo).toHaveBeenCalledWith({ top: 160, behavior: 'instant' })
  go('start')
  panel.scrollTo.mockClear()
  fireEvent.click(screen.getByRole('button', { name: '折叠目录' }))
  expect(panel.closest('[inert]')).not.toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  go('last')
  expect(panel.scrollTo).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '展开目录' }))
  expect(panel.scrollTo).toHaveBeenCalledWith({ top: 160, behavior: 'instant' })
  expect(window.scrollTo).not.toHaveBeenCalled()
})

it('小屏目录折叠后键盘循环跳过隐藏链接，Esc 回到入口', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(outline('body'))
  const entry = screen.getByRole('button', { name: '切换目录' })
  const panel = document.getElementById('article-outline')
  expect(panel).toHaveAttribute('inert')
  fireEvent.click(entry)
  expect(panel).not.toHaveAttribute('inert')
  const toggle = screen.getByRole('button', { name: '折叠目录' })
  fireEvent.click(toggle)
  fireEvent.keyDown(toggle, { key: 'Tab', shiftKey: true })
  expect(screen.getByRole('button', { name: '关闭目录' })).toHaveFocus()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(entry).toHaveFocus()
  expect(panel).toHaveAttribute('inert')
})
