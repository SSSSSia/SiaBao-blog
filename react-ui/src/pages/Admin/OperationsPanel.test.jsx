import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { statisticsApi } from '../../api/statistics'
import { backupApi } from '../../api/backup'
import OperationsPanel from './OperationsPanel'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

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
  vi.spyOn(backupApi, 'status').mockResolvedValue({ configured: true, state: 'idle' })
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

it('运行详情收起时立即退出焦点顺序，快速反向展开仍复用同一组备份按钮', async () => {
  vi.spyOn(statisticsApi, 'getOperations').mockResolvedValue(snapshot)
  vi.spyOn(backupApi, 'status').mockResolvedValue({ configured: true, state: 'idle' })
  render(<OperationsPanel />)
  const toggle = await screen.findByRole('button', { name: /2 项需关注/ })
  const panel = document.getElementById(toggle.getAttribute('aria-controls'))
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(panel).toHaveAttribute('inert')
  expect(panel).toHaveAttribute('aria-hidden', 'true')
  expect(screen.queryByRole('button', { name: '下载备份' })).toBeNull()

  fireEvent.click(toggle)
  const download = screen.getByRole('button', { name: '下载备份' })
  expect(panel).not.toHaveAttribute('inert')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(toggle)
  expect(panel).toHaveAttribute('inert')
  expect(panel).not.toHaveAttribute('hidden')
  expect(download).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '下载备份' })).toBeNull()
  expect(screen.getByRole('button', { name: '重新检查' })).toBeEnabled()
  await act(async () => fireEvent.click(toggle))
  expect(screen.getByRole('button', { name: '下载备份' })).toBe(download)
})

it('备份完成后重新读取站点状态，收起时仍跟进任务，重新检查不会发起备份', async () => {
  const get = vi.spyOn(statisticsApi, 'getOperations').mockResolvedValueOnce(snapshot)
    .mockResolvedValue({ ...snapshot, checks: snapshot.checks.map(row => ({ ...row, state: 'ok', detail: '已核验' })) })
  const read = vi.spyOn(backupApi, 'status')
    .mockResolvedValueOnce({ configured: true, state: 'running', detail: '正在备份到远端' })
    .mockResolvedValue({ configured: true, state: 'verified', detail: '备份已通过核验' })
  const start = vi.spyOn(backupApi, 'start')
  render(<OperationsPanel />)
  const toggle = await screen.findByRole('button', { name: /2 项需关注/ })
  expect(read).not.toHaveBeenCalled()
  vi.useFakeTimers()
  await act(async () => { fireEvent.click(toggle) })
  expect(screen.getByRole('button', { name: /备份中/ })).toBeDisabled()
  await act(async () => { fireEvent.click(toggle) })
  await act(async () => { await vi.advanceTimersByTimeAsync(4200) })
  expect(screen.getByText('站点运行正常')).toBeVisible()
  expect(get.mock.calls).toEqual([[false], [true]])
  expect(start).not.toHaveBeenCalled()
  await act(async () => { await vi.advanceTimersByTimeAsync(12000) })
  expect(read).toHaveBeenCalledTimes(2)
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
