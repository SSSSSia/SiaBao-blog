import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { statisticsApi } from '../../api/statistics'
import OperationsPanel from './OperationsPanel'

afterEach(() => vi.restoreAllMocks())

const snapshot = {
  checked_at: '2026-12-29T16:50:00Z',
  checks: [
    { key: 'https', state: 'ok', detail: '首页可用' },
    { key: 'backup', state: 'warning', detail: '有待备份的本地变更' },
    { key: 'disk', state: 'error', detail: '仅剩 0.1 GB' },
  ],
  recovered: [],
}

it('异常可展开查看，再次核验后展示已恢复的项目', async () => {
  const get = vi.spyOn(statisticsApi, 'getOperations').mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, recovered: ['disk', 'backup'], checks: snapshot.checks.map(
      row => ({ ...row, state: 'ok', detail: '已核验' })) })
  render(<OperationsPanel />)
  const trigger = await screen.findByRole('button', { name: /2 项需关注/ })
  expect(trigger).toHaveTextContent('内容备份')
  expect(trigger).toHaveTextContent('磁盘空间')
  fireEvent.click(trigger)
  expect(screen.getByText('有待备份的本地变更')).toBeVisible()
  expect(screen.getByText('仅剩 0.1 GB')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }))
  expect(await screen.findByText(/运行正常/)).toBeVisible()
  expect(screen.getByText(/已恢复/)).toHaveTextContent('内容备份')
  expect(get.mock.calls).toEqual([[false], [true]])
})

it('加载失败和缺少回执不显示正常，可手动重新检查', async () => {
  vi.spyOn(statisticsApi, 'getOperations').mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce({ ...snapshot, checks: [{ key: 'backup', state: 'unknown', detail: '尚无回执' }] })
  render(<OperationsPanel />)
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法获取运行状态')
  fireEvent.click(screen.getByText('重新检查'))
  expect(await screen.findByText(/1 项需关注/)).toBeVisible()
  expect(screen.queryByText(/运行正常/)).toBeNull()
  expect(screen.queryByText(/private/)).toBeNull()
})
