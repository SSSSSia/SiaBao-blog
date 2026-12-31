import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import Heatmap from './Heatmap'

it('经过空白日期时，上一个提示原位淡出，悬停新日期立即更新内容', () => {
  const data = {
    '2026-05-08': { count: 1, articles: [{ title: '第一篇' }] },
    '2026-05-10': { count: 1, articles: [{ title: '第二篇' }] },
  }
  const { container } = render(<Heatmap data={data} year={2026} years={[2026]} />)
  const [first, second] = [...container.querySelectorAll('.heatmap-cell')].filter(cell => cell.style.cursor === 'pointer')
  fireEvent.mouseEnter(first, { clientX: 200, clientY: 160 })
  const tip = screen.getByText('第一篇').closest('.heatmap-tooltip')
  const initialTop = tip.style.top
  expect(tip).toHaveAttribute('aria-hidden', 'false')
  fireEvent.mouseLeave(first)
  fireEvent.mouseEnter(first.nextElementSibling, { clientX: 200, clientY: 175 })
  expect(tip).toHaveAttribute('aria-hidden', 'true')
  expect(tip).toHaveTextContent('第一篇')
  expect(tip.style.top).toBe(initialTop)
  fireEvent.mouseEnter(second, { clientX: 220, clientY: 100 })
  expect(tip).toHaveAttribute('aria-hidden', 'false')
  expect(tip).toHaveTextContent('第二篇')
  expect(tip).not.toHaveTextContent('第一篇')
})
