import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { adminToast } from '../../utils/adminToast'
import uploadApi from '../../api/upload'
import ImageUpload from './ImageUpload'

vi.mock('../../api/upload', () => ({ default: { uploadImage: vi.fn() } }))
vi.mock('../../utils/adminToast', () => ({ adminToast: { saveError: vi.fn() } }))

it('无效文件通过后台提示反馈，不上传也不覆盖当前图片', () => {
  const change = vi.fn()
  const { container } = render(<ImageUpload onChange={change} />)
  const input = container.querySelector('input[type=file]')
  const choose = file => fireEvent.change(input, { target: { files: [file] } })
  choose(new File(['示例'], 'demo.txt', { type: 'text/plain' }))
  expect(adminToast.saveError).toHaveBeenLastCalledWith('请选择图片文件')
  choose({ type: 'image/png', size: 5 * 1024 * 1024 + 1 })
  expect(adminToast.saveError).toHaveBeenLastCalledWith('图片大小不能超过 5MB')
  expect(uploadApi.uploadImage).not.toHaveBeenCalled()
  expect(change).not.toHaveBeenCalled()
})
