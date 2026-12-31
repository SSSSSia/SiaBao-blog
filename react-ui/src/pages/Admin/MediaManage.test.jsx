import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mediaApi } from '../../api/upload'
import MediaManage from './MediaManage'

const used = { path: 'general/a.jpg', filename: 'a.jpg', url: '/public/uploads/general/a.jpg',
  references: [{ kind: 'history', title: '检索实践', article_id: 'p' }], size: 100 }
const free = { ...used, path: 'other/b.jpg', url: '/public/uploads/other/b.jpg', filename: 'b.jpg', references: [] }
const removed = { ...free, url: undefined, id: 'recycle', removed_at: '2026-12-01T01:00:00Z', can_purge: true }

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('image', { headers: { 'Content-Type': 'image/png' } })))
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:private-preview')
    static revokeObjectURL = vi.fn()
  })
})

afterEach(() => {
  localStorage.removeItem('my-blog_token')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('资源筛选共用一个滑动背景，切换后选中项和资源列表同步更新', async () => {
  const list = vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [removed] })
  const { container } = render(<MediaManage />)
  const all = await screen.findByRole('button', { name: '全部 2', pressed: true })
  const indicator = container.querySelector('.media-tabs .selection-indicator')
  expect(indicator).toHaveAttribute('aria-hidden', 'true')
  const select = name => {
    const button = screen.getByRole('button', { name })
    fireEvent.click(button)
    expect(screen.getByRole('button', { pressed: true })).toBe(button)
    expect(container.querySelectorAll('.media-tabs .selection-indicator')).toHaveLength(1)
    expect(indicator).toBeInTheDocument()
  }
  select('已引用 1')
  expect(screen.getByRole('article')).toHaveTextContent('a.jpg')
  select('未引用 1')
  expect(screen.getByRole('article')).toHaveTextContent('b.jpg')
  select('回收站 1')
  expect(screen.getByRole('button', { name: '恢复原图' })).toBeEnabled()
  select('全部 2')
  expect(all).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(list).toHaveBeenCalledTimes(1)
})

it('按引用标题搜索，复用图片时不移动原图，已引用图片不能被回收', async () => {
  vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [] })
  const reuse = vi.fn()
  render(<MediaManage onPick={reuse} />)
  await screen.findByText('a.jpg')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '检索实践' } })
  expect(screen.queryByText('b.jpg')).toBeNull()
  expect(screen.queryByRole('button', { name: /回收站/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '未引用 1' }))
  expect(screen.getByText('没有匹配的图片')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '已引用 1' }))
  expect(screen.getByRole('searchbox')).toHaveValue('检索实践')
  fireEvent.click(screen.getByRole('button', { name: '插入图片' }))
  expect(reuse).toHaveBeenCalledWith(used)
})

it('移入回收站前要确认，新移入的图片可以直接恢复或手动永久删除', async () => {
  const list = vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [] })
  const recycle = vi.spyOn(mediaApi, 'recycle').mockResolvedValue({})
  const restore = vi.spyOn(mediaApi, 'restore').mockResolvedValue({})
  render(<MediaManage />)
  await screen.findByText('a.jpg')
  const buttons = screen.getAllByRole('button', { name: '移入回收站' })
  expect(buttons[0]).toBeDisabled()
  fireEvent.click(buttons[1])
  expect(recycle).not.toHaveBeenCalled()
  list.mockResolvedValue({ items: [used], trash: [removed] })
  fireEvent.click(await screen.findByRole('button', { name: '确认移入' }))
  await waitFor(() => expect(recycle).toHaveBeenCalledWith(free.path))
  fireEvent.click(screen.getByRole('button', { name: /回收站 1/ }))
  expect(screen.getByRole('button', { name: '永久删除' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '恢复原图' }))
  await waitFor(() => expect(restore).toHaveBeenCalledWith('recycle'))
})

it('回收站通过鉴权接口预览，复用同一张图片，离开时释放临时地址', async () => {
  localStorage.setItem('my-blog_token', JSON.stringify('test-token'))
  vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [], trash: [removed] })
  render(<MediaManage />)
  fireEvent.click(await screen.findByRole('button', { name: '回收站 1' }))
  const thumb = await screen.findByRole('button', { name: /预览 b.jpg/ })
  await waitFor(() => expect(thumb.querySelector('img')).toHaveAttribute('src', 'blob:private-preview'))
  expect(fetch).toHaveBeenCalledWith('/api/upload/library/trash/recycle/preview', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
  }))
  fireEvent.click(thumb)
  const dialog = screen.getByRole('dialog', { name: '图片预览' })
  expect(dialog.querySelector('img')).toHaveAttribute('src', 'blob:private-preview')
  expect(dialog).toHaveTextContent(removed.path)
  fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
  fireEvent.click(screen.getByRole('button', { name: '全部 0' }))
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private-preview')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('永久删除先核对图片，取消不删除，确认后仅删除该条并刷新列表', async () => {
  const list = vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [], trash: [removed] })
  const purge = vi.spyOn(mediaApi, 'purge').mockResolvedValue({})
  render(<MediaManage />)
  fireEvent.click(await screen.findByRole('button', { name: '回收站 1' }))
  const button = screen.getByRole('button', { name: '永久删除' })
  fireEvent.click(button)
  expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()
  expect(screen.getByRole('dialog')).toHaveTextContent(/无法撤销/)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(purge).not.toHaveBeenCalled()
  fireEvent.click(button)
  list.mockResolvedValue({ items: [], trash: [] })
  fireEvent.click(screen.getByRole('button', { name: '确认永久删除' }))
  await screen.findByText('此处暂无图片')
  expect(purge).toHaveBeenCalledExactlyOnceWith('recycle')
})

it('有新引用时禁止永久删除，预览失败也能看到原始信息并恢复', async () => {
  fetch.mockRejectedValueOnce(new Error('预览不可用'))
  vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [], trash: [{ ...removed, references: used.references }] })
  render(<MediaManage />)
  fireEvent.click(await screen.findByRole('button', { name: '回收站 1' }))
  expect(await screen.findByText('预览不可用')).toBeInTheDocument()
  expect(screen.getByText('b.jpg')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '永久删除' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '恢复原图' })).toBeEnabled()
  fireEvent.click(screen.getByText('查看引用'))
  expect(screen.getByText(/历史版本 · 检索实践/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重试预览 b.jpg' }))
  const thumb = screen.getByRole('button', { name: '预览 b.jpg' })
  await waitFor(() => expect(thumb.querySelector('img')).toHaveAttribute('src', 'blob:private-preview'))
  expect(screen.getByRole('button', { name: '永久删除' })).toBeDisabled()
})
