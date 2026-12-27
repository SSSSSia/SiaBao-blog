import { fireEvent, render, screen } from '@testing-library/react'
import MermaidLightbox from './MermaidLightbox'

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
