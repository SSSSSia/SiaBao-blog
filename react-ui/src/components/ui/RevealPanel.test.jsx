import { act, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import RevealPanel from './RevealPanel'

it('收起时禁用旧操作，快速重开后旧过渡不会关闭新的面板', async () => {
  const { rerender } = render(<RevealPanel><button>仍然发布</button></RevealPanel>)
  const panel = screen.getByRole('button').closest('.reveal-panel')
  let finish
  const finished = new Promise(resolve => { finish = resolve })
  panel.getAnimations = () => [{ transitionProperty: 'opacity', finished }]
  rerender(<RevealPanel />)
  expect(panel).toHaveAttribute('inert')
  expect(panel).toHaveTextContent('仍然发布')
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<RevealPanel><button>继续编辑</button></RevealPanel>)
  await act(async () => { finish() })
  expect(screen.getByRole('button')).toHaveTextContent('继续编辑')
  panel.getAnimations = () => []
  await act(async () => { rerender(<RevealPanel />) })
  expect(panel).not.toBeInTheDocument()
})
