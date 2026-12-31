import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ConfirmModal } from './ConfirmDialog'
import { confirm } from '../../utils/confirmDialog'

it('确认时等待退场结束，连续点击或按 Esc 不重复执行，关闭后还原焦点', async () => {
  const accept = vi.fn()
  render(<button onClick={() => confirm('确定要移入回收站吗？', accept)}>移入回收站</button>)
  const opener = screen.getByRole('button')
  opener.focus()
  fireEvent.click(opener)
  const dialog = screen.getByRole('dialog', { name: '确认操作' })
  expect(dialog).toHaveAccessibleDescription('确定要移入回收站吗？')
  expect(screen.getByText('取消')).toHaveFocus()
  expect(document.body.style.overflow).toBe('hidden')

  let finish
  const finished = new Promise(resolve => { finish = resolve })
  dialog.getAnimations = () => [{ transitionProperty: 'opacity', finished }]
  const button = screen.getByText('确定')
  fireEvent.click(button)
  fireEvent.click(button)
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(dialog).toHaveAttribute('inert')
  expect(accept).not.toHaveBeenCalled()
  await act(async () => { finish() })
  expect(accept).toHaveBeenCalledTimes(1)
  expect(dialog).not.toBeInTheDocument()
  expect(document.body.style.overflow).toBe('')
  expect(opener).toHaveFocus()
})

it('无过渡时 Esc 立即取消，不应用摘要', () => {
  const accept = vi.fn()
  const cancel = vi.fn()
  render(<ConfirmModal title="AI摘要已生成" message="文章摘要" onConfirm={accept} onCancel={cancel} />)
  const dialog = screen.getByRole('dialog', { name: 'AI摘要已生成' })
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(accept).not.toHaveBeenCalled()
})
