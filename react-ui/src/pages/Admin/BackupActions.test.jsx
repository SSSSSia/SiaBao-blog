import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { backupApi } from '../../api/backup'
import BackupActions from './BackupActions'

const endpoint = '/api/operations/backup'
const idle = { configured: true, state: 'idle', detail: '' }
const button = name => screen.getByRole('button', { name })
const click = name => fireEvent.click(button(name))

beforeEach(() => {
  localStorage.setItem('my-blog_token', JSON.stringify('backup-test'))
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true } },
    close: { configurable: true, value() {
      this.open = false
      this.dispatchEvent(new Event('close'))
    } },
  })
})
afterEach(() => {
  localStorage.clear()
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('先确认私有仓库，取消不提交，提交后只轮询直至核验通过', async () => {
  let status = idle
  const requests = []
  vi.stubGlobal('fetch', async (url, options) => {
    requests.push([url, options.method, options.headers.Authorization, options.body])
    if (options.method === 'POST') status = { ...idle, state: 'running', detail: '任务进行中' }
    return Response.json({ code: '200', data: status })
  })
  const settled = vi.fn()
  render(<BackupActions open onSettled={settled} />)
  await waitFor(() => expect(button('立即备份')).toBeEnabled())
  click('立即备份')
  expect(screen.getByRole('dialog')).toHaveTextContent('请确认服务器配置的内容仓库为私有仓库')
  click('取消')
  expect(requests).toEqual([[endpoint, 'GET', 'Bearer backup-test', undefined]])
  vi.useFakeTimers()
  click('立即备份')
  const dialog = screen.getByRole('dialog')
  let finish
  const finished = new Promise(resolve => { finish = resolve })
  dialog.getAnimations = () => [{ transitionProperty: 'transform', finished }]
  click('确认备份')
  click('确认备份')
  expect(dialog).toHaveAttribute('inert')
  expect(requests.filter(call => call[1] === 'POST')).toHaveLength(0)
  await act(async () => { finish() })
  expect(dialog).not.toBeInTheDocument()
  expect(button('备份中…')).toBeDisabled()
  expect(button('下载备份')).toBeDisabled()
  expect(screen.getByText('任务进行中')).toBeVisible()
  status = { ...idle, state: 'verified', detail: '远端已核验' }
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(screen.getByText('远端已核验')).toBeVisible()
  expect(settled).toHaveBeenCalledTimes(1)
  expect(requests.filter(call => call[1] === 'POST')).toEqual([
    [endpoint, 'POST', 'Bearer backup-test', '{"confirm":true}'],
  ])
})

it('并发冲突跟进已有任务，轮询失败后不重复提交，失败回执允许再次确认', async () => {
  const start = vi.spyOn(backupApi, 'start').mockRejectedValue({ status: 409 })
  vi.spyOn(backupApi, 'status').mockResolvedValueOnce(idle).mockRejectedValueOnce(new Error('private'))
    .mockResolvedValue({ ...idle, state: 'failed', detail: '核验失败，请重试' })
  const settled = vi.fn()
  render(<BackupActions open onSettled={settled} />)
  await waitFor(() => expect(button('立即备份')).toBeEnabled())
  vi.useFakeTimers()
  click('立即备份')
  await act(async () => { click('确认备份') })
  expect(screen.getByText(/已有备份任务/)).toBeVisible()
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(screen.getByText(/自动重试/)).toBeVisible()
  expect(button('备份中…')).toBeDisabled()
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(screen.getByText('核验失败，请重试')).toBeVisible()
  click('立即备份')
  expect(button('确认备份')).toBeEnabled()
  expect(start).toHaveBeenCalledTimes(1)
  expect(settled).toHaveBeenCalledTimes(1)
})

it('未配置远端可独立确认下载，鉴权 POST 获取 ZIP 后只保存附件', async () => {
  vi.spyOn(backupApi, 'status').mockResolvedValue({ ...idle, configured: false })
  const start = vi.spyOn(backupApi, 'start')
  const name = 'siabao-content-20261230-160000.zip'
  const fetch = vi.fn().mockResolvedValue(new Response('PK', { headers: {
    'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="' + name + '"',
  } }))
  vi.stubGlobal('fetch', fetch)
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const create = vi.fn(() => 'blob:backup-test')
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create
    static revokeObjectURL = revoke
  })
  render(<BackupActions open onSettled={vi.fn()} />)
  await screen.findByText(/仍可下载/)
  expect(button('立即备份')).toBeDisabled()
  click('下载备份')
  expect(screen.getByRole('dialog')).toHaveTextContent('私有数据')
  click('取消')
  expect(fetch).not.toHaveBeenCalled()
  vi.useFakeTimers()
  click('下载备份')
  await act(async () => { click('确认下载') })
  expect(fetch).toHaveBeenCalledWith(endpoint + '/download', expect.objectContaining({
    method: 'POST', body: '{"confirm":true}', cache: 'no-store',
    headers: expect.objectContaining({ Authorization: 'Bearer backup-test' }),
  }))
  expect(start).not.toHaveBeenCalled()
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.contexts[0].download).toBe(name)
  expect(screen.getByText(/已交给浏览器/)).toHaveTextContent(name)
  await vi.advanceTimersByTimeAsync(30000)
  expect(revoke).toHaveBeenCalledWith('blob:backup-test')
})

it('读取状态失败可手动重试，服务器异常不会下载错误页或泄露内部错误', async () => {
  vi.spyOn(backupApi, 'status').mockRejectedValueOnce(new Error('private')).mockResolvedValue(idle)
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const fetch = vi.fn().mockResolvedValueOnce(new Response('<html>private</html>'))
    .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'application/zip' } }))
    .mockResolvedValueOnce(Response.json({ message: 'private' }, { status: 409 }))
  vi.stubGlobal('fetch', fetch)
  render(<BackupActions open onSettled={vi.fn()} />)
  await screen.findByText('重试')
  expect(button('立即备份')).toBeDisabled()
  click('重试')
  await waitFor(() => expect(button('立即备份')).toBeEnabled())
  for (let i = 0; i < 3; i++) {
    click('下载备份')
    click('确认下载')
    expect(await screen.findByRole('alert')).not.toHaveTextContent('private')
  }
  expect(save).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(3)
})
