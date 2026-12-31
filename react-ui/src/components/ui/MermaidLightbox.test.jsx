import { act, fireEvent, render, screen } from '@testing-library/react'
import MermaidLightbox from './MermaidLightbox'

it('图表退场期间重复关闭只回调一次，过渡被取消也能完成关闭', async () => {
  const close = vi.fn()
  render(<MermaidLightbox isOpen onClose={close} svgHtml="<svg></svg>" />)
  const panel = screen.getByRole('dialog', { name: '图表预览' })
  let cancel
  const finished = new Promise((_, reject) => { cancel = reject })
  panel.getAnimations = () => [{ transitionProperty: 'opacity', finished }]
  fireEvent.click(screen.getByLabelText('关闭'))
  fireEvent(panel, new Event('cancel', { cancelable: true }))
  expect(panel).toHaveAttribute('inert')
  expect(close).not.toHaveBeenCalled()
  await act(async () => cancel())
  expect(close).toHaveBeenCalledTimes(1)
})

it('关闭后恢复原滚动设置，再打开时从原始比例开始', () => {
  const previous = document.body.style.overflow
  document.body.style.overflow = 'auto'
  try {
    const diagram = <MermaidLightbox isOpen svgHtml="<svg></svg>" />
    const { rerender } = render(diagram)
    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    expect(screen.getByText('125%')).toBeInTheDocument()
    rerender(<MermaidLightbox isOpen={false} />)
    expect(document.body.style.overflow).toBe('auto')
    rerender(diagram)
    expect(screen.getByText('100%')).toBeInTheDocument()
    rerender(<MermaidLightbox isOpen={false} />)
  } finally {
    document.body.style.overflow = previous
  }
})
