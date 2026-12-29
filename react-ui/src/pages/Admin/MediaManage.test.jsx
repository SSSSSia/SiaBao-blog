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

it('按引用标题搜索，复用图片时不移动原图，已引用图片不能被回收', async () => {
  vi.spyOn(mediaApi, 'list').mockResolvedValue({ items: [used, free], trash: [], grace_days: 30 })
  const reuse = vi.fn()
  render(<MediaManage onPick={reuse} />)
  await screen.findByText('a.jpg')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '检索实践' } })
  expect(screen.queryByText('b.jpg')).toBeNull()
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
