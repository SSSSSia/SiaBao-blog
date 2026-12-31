import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { mediaApi } from '../../api/upload'
import MediaManage from './MediaManage'

const used = { path: 'general/a.jpg', filename: 'a.jpg', url: '/public/uploads/general/a.jpg',
  references: [{ kind: 'history', title: '检索实践', article_id: 'p' }], size: 100 }
const free = { ...used, path: 'other/b.jpg', url: '/public/uploads/other/b.jpg', filename: 'b.jpg', references: [] }
const removed = { ...free, id: 'recycle', removed_at: '2026-12-01T01:00:00Z',
  eligible_at: '2026-12-31T01:00:00Z', can_purge: false }

afterEach(() => vi.restoreAllMocks())

it('资源筛选共用一个滑动背景，切换后选中项和资源列表同步更新', async () => {
  const list = vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [removed], grace_days: 30 })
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
  vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [], grace_days: 30 })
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

it('移入回收站前要确认，保留期间可恢复但不能提前永久删除', async () => {
  const list = vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [], grace_days: 30 })
  const recycle = vi.spyOn(mediaApi, 'recycle').mockResolvedValue({})
  const restore = vi.spyOn(mediaApi, 'restore').mockResolvedValue({})
  render(<MediaManage />)
  await screen.findByText('a.jpg')
  const buttons = screen.getAllByRole('button', { name: '移入回收站' })
  expect(buttons[0]).toBeDisabled()
  fireEvent.click(buttons[1])
  expect(recycle).not.toHaveBeenCalled()
  list.mockResolvedValue({ items: [used], trash: [removed], grace_days: 30 })
  fireEvent.click(await screen.findByRole('button', { name: '确认移入' }))
  await waitFor(() => expect(recycle).toHaveBeenCalledWith(free.path))
  fireEvent.click(screen.getByRole('button', { name: /回收站 1/ }))
  expect(screen.getByRole('button', { name: '永久删除' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '恢复原图' }))
  await waitFor(() => expect(restore).toHaveBeenCalledWith('recycle'))
})
