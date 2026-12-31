import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Sidebar from './Sidebar'

const categories = Array.from({ length: 12 }, (_, i) => ({ name: '分类' + i, count: 12 - i }))
const tags = Array.from({ length: 26 }, (_, i) => ({ name: 'Tag' + i, count: 26 - i }))

function panel(selection = {}) {
  const onChange = vi.fn()
  render(<MemoryRouter><Sidebar categories={categories} tags={tags} selection={selection} onChange={onChange} /></MemoryRouter>)
  return onChange
}

it('另一组条件变化时平滑调整高度，中途清除从当前高度继续，不重播相同内容', () => {
  let inFlight = false
  const animate = vi.fn(frames => ({
    get playState() { return inFlight ? 'running' : 'finished' },
    cancel() { if (frames[0].height) inFlight = false },
  }))
  const initial = Element.prototype.animate
  Element.prototype.animate = animate
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const height = inFlight ? 115 : this.querySelectorAll('button.sidebar-choice').length * 20
    return { width: 280, height }
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  try {
    const renderPanel = labels => <Sidebar categories={categories} tags={labels} onChange={vi.fn()} />
    const { rerender } = render(renderPanel(tags))
    const heights = () => animate.mock.calls.filter(([frames]) => frames[0].height).map(([frames]) => frames.map(f => f.height))
    expect(heights()).toEqual([])
    rerender(renderPanel(tags.slice(0, 2)))
    expect(heights()).toEqual([['200px', '40px']])
    expect(screen.queryByLabelText('筛选标签 Tag2')).toBeNull()
    const leaving = document.querySelector('[data-kind="tag"] .sidebar-leaving')
    expect(leaving).toHaveAttribute('inert')
    expect(leaving).toHaveTextContent('#Tag2')
    expect(leaving.querySelector('button, a')).toBeNull()
    rerender(renderPanel(tags.slice(0, 2)))
    expect(heights()).toHaveLength(1)
    inFlight = true
    rerender(renderPanel(tags))
    expect(heights().at(-1)).toEqual(['115px', '200px'])
    expect(leaving).toBeEmptyDOMElement()
    rerender(renderPanel([]))
    expect(heights().at(-1)).toEqual(['200px', '0px'])
    expect(screen.queryByRole('region', { name: '标签' })).toBeNull()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    rerender(renderPanel(tags.slice(0, 3)))
    expect(heights()).toHaveLength(3)
    expect(leaving).toBeEmptyDOMElement()
  } finally {
    bounds.mockRestore()
    if (initial) Element.prototype.animate = initial
    else delete Element.prototype.animate
    vi.unstubAllGlobals()
  }
})

it('分类和标签可分别切换，折叠期间移除选项的键盘焦点', () => {
  panel({ category: '分类1', tag: 'Tag2' })
  for (const [name, item] of [['分类', '分类1'], ['标签', 'Tag2']]) {
    const button = screen.getByText(name, { selector: 'button' })
    const group = document.getElementById(button.getAttribute('aria-controls'))
    expect(group.querySelector('.sidebar-marker')).toBeInTheDocument()
    expect(screen.getByLabelText('筛选' + name + ' ' + item)).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button)
    expect(group).toHaveAttribute('inert')
    expect(group).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(button)
    expect(group).not.toHaveAttribute('inert')
  }
})

it('默认精简展示，选中的低频项仍然可见，支持展开和折叠', () => {
  const onChange = panel({ tag: 'Tag25' })
  expect(screen.queryByLabelText('筛选分类 分类11')).toBeNull()
  const picked = screen.getByLabelText('筛选标签 Tag25')
  expect(picked).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(picked)
  expect(onChange).toHaveBeenCalledWith({ tag: null })
  fireEvent.click(screen.getByRole('button', { name: /展开全部分类/ }))
  expect(screen.getByLabelText('筛选分类 分类11')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '收起分类' }))
  expect(screen.queryByLabelText('筛选分类 分类11')).toBeNull()
})

it('查找只筛选侧栏名称，不改文章查询，用 # 查标签，Esc 清除查找', () => {
  const onChange = panel()
  const field = screen.getByLabelText('查找分类或标签')
  fireEvent.change(field, { target: { value: '#taG25' } })
  expect(screen.getByLabelText('筛选标签 Tag25')).toHaveTextContent('1')
  expect(screen.queryByLabelText('筛选标签 Tag1')).toBeNull()
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: 'not here' } })
  expect(screen.getByText('没有匹配的分类或标签')).toBeVisible()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(field).toHaveValue('')
  expect(screen.getByLabelText('筛选标签 Tag0')).toBeVisible()
})

it('独立分类与标签页仍然使用普通导航链接', () => {
  render(<MemoryRouter><Sidebar categories={[{ id: 1, name: '技术', slug: 'tech', count: 2 }]}
    tags={[{ id: 1, name: 'C++', slug: 'c++', count: 1 }]} /></MemoryRouter>)
  expect(screen.getByRole('link', { name: /技术/ })).toHaveAttribute('href', '/category/tech')
  expect(screen.getByRole('link', { name: /C\+\+/ })).toHaveAttribute('href', '/tag/c%2B%2B')
  expect(screen.queryByLabelText('查找分类或标签')).toBeNull()
})

it('过期的条件可以删除，同时保留常用的 8 个有效分类', () => {
  panel({ category: '过期' })
  expect(screen.getByLabelText('筛选分类 过期')).toHaveTextContent('0')
  expect(screen.getByLabelText('筛选分类 分类7')).toBeVisible()
  expect(screen.getByLabelText('展开全部分类')).toHaveTextContent('展开其余 4 个')
})

it('折起分组后通过查找选择选项，该组重新展开以便确认', () => {
  panel()
  fireEvent.click(screen.getByText('标签', { selector: 'button' }))
  const field = screen.getByLabelText('查找分类或标签')
  fireEvent.change(field, { target: { value: '#Tag0' } })
  fireEvent.click(screen.getByLabelText('筛选标签 Tag0'))
  expect(field).toHaveValue('')
  expect(screen.getByLabelText('筛选标签 Tag0')).toBeVisible()
})

it('手机分类、标签直达页默认收起导航，展开后能访问低频链接', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  try {
    render(<MemoryRouter><Sidebar
      categories={categories.map((item, i) => ({ ...item, slug: 'group-' + i }))}
      tags={tags.map((item, i) => ({ ...item, slug: 'tag-' + i })).reverse()}
    /></MemoryRouter>)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    fireEvent.click(screen.getByText('标签', { selector: 'button' }))
    const visible = screen.getAllByRole('link')
    expect(visible).toHaveLength(10)
    expect(visible[0]).toHaveAttribute('href', '/tag/tag-0')
    fireEvent.click(screen.getByLabelText('展开全部标签'))
    expect(screen.getByRole('link', { name: /Tag25/ })).toHaveAttribute('href', '/tag/tag-25')
  } finally {
    vi.unstubAllGlobals()
  }
})
