import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Select from './Select'

it('从选中项开始用方向键选择，支持数字、取消、焦点恢复和外部关闭', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<Select ariaLabel="每页条数" value={10} onChange={onChange}
    options={[5, 10, 20].map(value => ({ value, label: value + ' 篇' }))} />)
  const trigger = screen.getByRole('button', { name: '每页条数' })
  await user.click(trigger)
  expect(screen.getByRole('option', { name: '10 篇' })).toHaveFocus()
  await user.keyboard('{ArrowUp}{Enter}')
  expect(onChange).toHaveBeenCalledWith(5)
  expect(trigger).toHaveFocus()
  await user.keyboard('{ArrowDown}{End}')
  expect(screen.getByRole('option', { name: '20 篇' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(trigger).toHaveFocus()
  await user.click(trigger)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('listbox')).toBeNull()
})
