import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import MarkdownEditor from './MarkdownEditor'

vi.mock('../../pages/Admin/MediaManage', () => ({
  default: ({ onPick }) => <button type="button" onClick={() => onPick({ url: '/demo.png' })}>插入图片</button>,
}))
vi.mock('../../queries/publicArticles', () => ({
  usePublicCatalog: () => ({ data: { articles: [{ id: 'sample', title: '文章示例' }] } }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function holdExit(dialog) {
  let finish
  const finished = new Promise(resolve => { finish = resolve })
  dialog.getAnimations = () => [{ transitionProperty: 'opacity', finished }]
  return () => act(async () => finish())
}

it('手机预览退场后焦点回到正文，Esc 不会同时退出全屏写作', async () => {
  vi.stubGlobal('innerWidth', 375)
  render(<MarkdownEditor />)
  const area = screen.getByRole('textbox')
  fireEvent.click(screen.getByLabelText('全屏写作'))
  fireEvent.click(screen.getByLabelText('显示预览'))
  const dialog = screen.getByRole('dialog', { name: '预览文章' })
  const close = screen.getByLabelText('关闭预览')
  expect(close).toHaveFocus()
  const finish = holdExit(dialog)
  fireEvent.keyDown(close, { key: 'Escape' })
  expect(dialog).toHaveAttribute('inert')
  await finish()
  expect(dialog).not.toBeInTheDocument()
  await waitFor(() => expect(area).toHaveFocus())
  expect(document.body.style.overflow).toBe('hidden')
  fireEvent.click(screen.getByLabelText('退出全屏'))
  expect(document.body.style.overflow).not.toBe('hidden')
})

it('资源库退场前不插入图片，重复点击只插入一次', async () => {
  const change = vi.fn()
  render(<MarkdownEditor onChange={change} />)
  fireEvent.click(screen.getByLabelText('从资源库插入'))
  const finish = holdExit(screen.getByRole('dialog', { name: '选择已有图片' }))
  const insert = await screen.findByText('插入图片')
  fireEvent.click(insert)
  fireEvent.click(insert)
  expect(change).not.toHaveBeenCalled()
  await finish()
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenCalledWith(expect.stringContaining('![图片](/demo.png)'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('大纲和链接建议退场时保留内容并停止交互，迅速重开后不会被旧计时器关闭', () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(<MarkdownEditor value="# 章节" />)
  const outline = screen.getByText('大纲')
  fireEvent.click(outline)
  const nav = screen.getByRole('navigation')
  fireEvent.click(outline)
  expect(nav).toHaveAttribute('inert')
  expect(nav).toHaveTextContent('章节')
  fireEvent.click(outline)
  const area = screen.getByRole('textbox')
  fireEvent.change(area, { target: { value: '[[文章' } })
  const panel = screen.getByRole('listbox')
  fireEvent.keyDown(area, { key: 'Escape' })
  expect(panel).toHaveAttribute('inert')
  expect(panel).toHaveTextContent('文章示例')
  expect(area).not.toHaveAttribute('aria-activedescendant')
  act(() => vi.advanceTimersByTime(200))
  expect(panel).not.toBeInTheDocument()
  expect(nav).not.toHaveAttribute('inert')
})
