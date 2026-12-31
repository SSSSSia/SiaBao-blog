import { render, screen } from '@testing-library/react'
import SelectionIndicator from './SelectionIndicator'

function navigation(current) {
  return <nav>
    <SelectionIndicator active={current} />
    <a href="/one" aria-current={current === 'one' ? 'page' : undefined}>第一项</a>
    <a href="/two" aria-current={current === 'two' ? 'page' : undefined}>第二项</a>
  </nav>
}

it('跟随当前页面链接的真实位置和大小，回退时复用同一滑块', () => {
  const { container, rerender } = render(navigation('one'))
  const marker = container.querySelector('.selection-indicator')
  const last = screen.getByRole('link', { name: '第二项' })
  Object.defineProperties(last, {
    offsetTop: { value: 60 }, offsetLeft: { value: 7 },
    offsetWidth: { value: 105 }, offsetHeight: { value: 44 },
  })
  rerender(navigation('two'))
  expect(marker.style.transform).toBe('translate(7px, 60px)')
  expect(marker.style.width).toBe('105px')
  expect(marker.style.height).toBe('44px')
  rerender(navigation('one'))
  expect(marker.style.transform).toBe('translate(0px, 0px)')
  expect(container.querySelector('.selection-indicator')).toBe(marker)
})
