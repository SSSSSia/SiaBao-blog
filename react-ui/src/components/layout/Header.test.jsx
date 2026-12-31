import { StrictMode } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import Header from './Header'

const positions = {
  '/': [100, 28],
  '/articles': [152, 28],
  '/series': [204, 28],
  '/explore': [256, 28],
  '/projects': [308, 28],
  '/about': [360, 32],
}
const animate = vi.fn()
const original = HTMLElement.prototype.animate
let zoom
let reduced
let mobile

beforeEach(() => {
  zoom = 1
  reduced = mobile = false
  vi.stubGlobal('matchMedia', query => ({
    matches: (query.includes('reduced-motion') && reduced) || (query.includes('max-width') && mobile),
  }))
  HTMLElement.prototype.animate = animate
  animate.mockClear()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const box = positions[this.closest('.header-nav-link')?.getAttribute('href')]
    return box ? { left: box[0] * zoom, width: box[1] * zoom } : { left: 0, width: 0 }
  })
})

afterEach(() => {
  if (original) HTMLElement.prototype.animate = original
  else delete HTMLElement.prototype.animate
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// 各个公开页面自带 Header，跳转会卸载旧导航。
function Page({ persistent }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  return <>
    <Header key={persistent ? 'header' : pathname} />
    <button onClick={() => navigate(-1)}>后退</button>
    <button onClick={() => navigate(1)}>前进</button>
    <button onClick={() => navigate('/tag/react')}>标签</button>
    <button onClick={() => navigate('/posts/sample')}>文章详情</button>
  </>
}

function mount(path = '/', persistent = false) {
  render(<StrictMode><MemoryRouter initialEntries={[path]}><Page persistent={persistent} /></MemoryRouter></StrictMode>)
}

const link = name => screen.getByRole('link', { name })
const click = name => fireEvent.click(screen.getByText(name))

it('首次加载静止，切页重新挂载导航时细线从旧位置移动到新链接，后退和前进方向正确', () => {
  mount()
  const initial = screen.getByRole('navigation')
  expect(animate).not.toHaveBeenCalled()
  click('关于')
  expect(screen.getByRole('navigation')).not.toBe(initial)
  expect(link('关于')).toHaveAttribute('aria-current', 'page')
  expect(animate).toHaveBeenCalledTimes(1)
  expect(animate.mock.calls[0][0][0].transform).toContain('translateX(-260px)')
  expect(animate.mock.calls[0][0][0].transform).toContain('scaleX(0.875)')
  click('后退')
  expect(animate.mock.calls[1][0][0].transform).toContain('translateX(260px)')
  click('前进')
  expect(animate.mock.calls[2][0][0].transform).toContain('translateX(-260px)')
})

it('缩放后读取实际布局，不按固定间距递推，且动画目标不改变链接', () => {
  mount('/series/sample')
  expect(link('专栏')).toHaveAttribute('aria-current', 'page')
  zoom = 1.25
  fireEvent(window, new Event('resize'))
  expect(animate).not.toHaveBeenCalled()
  click('项目')
  expect(animate.mock.calls[0][0][0].transform).toContain('translateX(-130px)')
  expect(link('项目')).toHaveAttribute('href', '/projects')
  expect(link('项目').querySelector('.header-nav-underline')).toHaveAttribute('aria-hidden', 'true')
})

it('由手机切换回桌面布局后，下一次导航立即恢复滑动', () => {
  mobile = true
  mount()
  mobile = false
  fireEvent(window, new Event('resize'))
  click('文章')
  expect(animate).toHaveBeenCalledTimes(1)
})

it('同一个 Header 实例切换栏目时也从上一个位置滑入', () => {
  mount('/', true)
  const initial = screen.getByRole('navigation')
  click('专栏')
  expect(screen.getByRole('navigation')).toBe(initial)
  expect(animate).toHaveBeenCalledTimes(1)
})

it('搜索和文章详情属于同一栏目，标签页无选中项，回到有选中项的页面不从旧位置滑入', () => {
  mount('/search?q=react')
  expect(link('文章')).toHaveAttribute('aria-current', 'page')
  click('文章详情')
  expect(link('文章')).toHaveAttribute('aria-current', 'page')
  click('标签')
  expect(document.querySelector('.header-nav-underline')).toBeNull()
  expect(document.querySelector('.header-nav [aria-current]')).toBeNull()
  click('探索')
  expect(link('探索')).toHaveAttribute('aria-current', 'page')
  expect(animate).not.toHaveBeenCalled()
})

it('手机菜单滑出时立即停用链接，Esc 将焦点还给菜单按钮', () => {
  mobile = true
  mount()
  const toggle = screen.getByLabelText('切换菜单')
  fireEvent.click(toggle)
  const nav = screen.getByRole('navigation')
  expect(nav).not.toHaveAttribute('inert')
  link('文章').focus()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(nav).toHaveAttribute('inert')
  expect(toggle).toHaveFocus()
  fireEvent.click(toggle)
  expect(nav).not.toHaveAttribute('inert')
})

it.each(['减少动态效果', '手机抽屉'])('%s 下保留导航和当前页语义，禁用横向滑动', mode => {
  reduced = mode === '减少动态效果'
  mobile = !reduced
  mount()
  if (mobile) fireEvent.click(screen.getByLabelText('切换菜单'))
  click('专栏')
  expect(link('专栏')).toHaveAttribute('aria-current', 'page')
  expect(animate).not.toHaveBeenCalled()
})
