import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { articleApi } from '../../api/articles'
import { exploreApi, streamNodeInsight } from '../../api/explore'
import { draw } from './constellation/render'
import Constellation from './Constellation'
import HoverTooltip from './constellation/HoverTooltip'

vi.mock('./constellation/render', () => ({ resolveEdgeNodes: vi.fn(), draw: vi.fn() }))
vi.mock('../../api/explore', () => ({ exploreApi: { getGraph: vi.fn() }, streamNodeInsight: vi.fn() }))

function Location() {
  return <output data-testid="location">{useLocation().search}</output>
}
function openView(view, url) {
  render(<MemoryRouter initialEntries={['/explore?' + url]}>
    <Location /><Constellation view={view} />
  </MemoryRouter>)
}
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform: vi.fn() })
  vi.mocked(streamNodeInsight).mockImplementation((_id, { onDelta }) => onDelta('示例解读'))
  vi.spyOn(articleApi, 'getList').mockResolvedValue({ articles: [
    { id: 'a', title: 'GraphRAG 构建', status: 'published', tags: ['GraphRAG'] },
  ] })
  vi.mocked(exploreApi.getGraph).mockResolvedValue({ graph: {
    nodes: [{ id: 'gh:org/repo', label: 'trending', category: 'GitHub', sources: ['github'] }],
    edges: [], meta: {},
  } })
})
afterEach(() => {
  localStorage.removeItem('explore_legend_collapsed')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('离开节点后保留提示内容供淡出，快速切换时复用浮层并更新内容', () => {
  const { rerender } = render(<HoverTooltip node={{ id: 'Rust' }} x={20} y={30} />)
  const tip = screen.getByRole('tooltip')
  rerender(<HoverTooltip node={null} x={20} y={30} />)
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(tip).toHaveTextContent('Rust')
  rerender(<HoverTooltip node={{ id: 'RAG' }} x={60} y={40} />)
  expect(screen.getByRole('tooltip')).toBe(tip)
  expect(tip).toHaveTextContent('RAG')
  expect(tip).toHaveStyle({ left: '60px', top: '40px' })
})

it('我的知识图谱不显示分类栏或筛选入口，旧图例偏好不影响文章和概念', async () => {
  localStorage.setItem('explore_legend_collapsed', '0')
  openView('mine', '')
  const nodes = await screen.findByRole('list', { name: '星图节点列表' })
  expect(nodes).toHaveTextContent('文章')
  expect(nodes).toHaveTextContent('概念')
  expect(screen.queryByRole('group', { name: '分类显隐' })).toBeNull()
  expect(screen.queryByRole('button', { name: /分类筛选/ })).toBeNull()
})

it('技术趋势只在工具栏提供分类筛选，关闭后保持筛选，可一次显示全部', async () => {
  localStorage.setItem('explore_legend_collapsed', '0')
  vi.mocked(exploreApi.getGraph).mockResolvedValue({ graph: {
    nodes: [
      { id: 'gh:org/repo', label: 'trending', category: 'GitHub', sources: ['github'] },
      { id: 'topic', label: 'Rust', category: '语言', sources: ['curated'] },
    ], edges: [{ source: 'topic', target: 'gh:org/repo' }], meta: {},
  } })
  openView('trends', 'view=trends')
  const trigger = await screen.findByRole('button', { name: '分类筛选' })
  expect(trigger.closest('.constellation-toolbar')).not.toBeNull()
  expect(screen.queryByRole('group', { name: '分类显隐' })).toBeNull()
  const panel = document.getElementById(trigger.getAttribute('aria-controls'))
  expect(panel).toHaveAttribute('inert')
  fireEvent.click(trigger)
  const item = screen.getByRole('button', { name: 'GitHub，1 个节点', pressed: true })
  fireEvent.click(item)
  expect(item).toHaveAttribute('aria-pressed', 'false')
  expect(trigger).toHaveAccessibleName('分类筛选，已隐藏 1 类')
  await waitFor(() => {
    const { nodes, edges } = vi.mocked(draw).mock.lastCall[1]
    expect(nodes.map(n => n.id)).toEqual(['topic'])
    expect(edges).toHaveLength(0)
  })
  expect(screen.getByRole('list', { name: '星图节点列表' })).not.toHaveTextContent('trending')
  fireEvent.pointerDown(screen.getByRole('application'))
  expect(panel).toHaveAttribute('inert')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(trigger)
  expect(item).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(screen.getByRole('button', { name: '显示全部' }))
  expect(item).toHaveAttribute('aria-pressed', 'true')
  expect(trigger).toHaveAccessibleName('分类筛选')
  await waitFor(() => expect(vi.mocked(draw).mock.lastCall[1].nodes).toHaveLength(2))
})

it('隐藏的项目不参与搜索，从飙升榜定位时只恢复对应分类', async () => {
  vi.mocked(exploreApi.getGraph).mockResolvedValue({
    graph: {
      nodes: [
        { id: 'gh:org/repo', label: 'trending', category: 'GitHub', sources: ['github'] },
        { id: 'topic', label: 'Rust', category: '语言', sources: ['curated'] },
      ],
      edges: [], meta: {},
    },
    trends: { daily: { items: [{ repo: 'org/repo', rank: 1, stars: 123 }] } },
  })
  openView('trends', 'view=trends')
  const trigger = await screen.findByLabelText('分类筛选')
  fireEvent.click(trigger)
  fireEvent.click(screen.getByLabelText('GitHub，1 个节点'))
  fireEvent.click(screen.getByLabelText('语言，1 个节点'))
  fireEvent.click(trigger)
  expect(screen.getByText('显示所有节点')).toBeVisible()
  const input = screen.getByLabelText('搜索星图节点')
  fireEvent.change(input, { target: { value: 'trending' } })
  expect(screen.queryByRole('option')).toBeNull()
  fireEvent.click(screen.getByText('GitHub 飙升榜'))
  fireEvent.click(screen.getByLabelText(/在图中定位 org\/repo/))
  expect(trigger).toHaveAccessibleName('分类筛选，已隐藏 1 类')
  expect(screen.queryByText('显示所有节点')).toBeNull()
  await waitFor(() => expect(vi.mocked(draw).mock.lastCall[1].nodes.map(n => n.id)).toEqual(['gh:org/repo']))
  fireEvent.focus(input)
  expect(screen.getByRole('option')).toHaveTextContent('trending')
})

it('筛选弹层优先响应 Esc，隐藏当前节点才退出对应的聚焦和详情', async () => {
  openView('trends', 'view=trends&focus=gh%3Aorg%2Frepo&select=gh%3Aorg%2Frepo')
  await screen.findByRole('region', { name: '节点详情' })
  fireEvent.click(screen.getByLabelText('全屏放大'))
  const trigger = screen.getByLabelText('分类筛选')
  fireEvent.click(trigger)
  fireEvent.keyDown(screen.getByLabelText('GitHub，1 个节点'), { key: 'Escape' })
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByLabelText('退出全屏')).toBeInTheDocument()
  expect(screen.getByLabelText('退出聚焦')).toBeInTheDocument()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByLabelText('GitHub，1 个节点'))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('?view=trends'))
  expect(screen.queryByLabelText('退出聚焦')).toBeNull()
  expect(screen.getByText('显示全部')).toBeEnabled()
})

it('文章入口能打开实际图谱节点和相关论文，站内新增节点不发起无效 AI 请求', async () => {
  openView('mine', 'select=tag%3Agraphrag')
  expect(await screen.findByRole('link', { name: 'GraphRAG 构建' })).toHaveAttribute('href', '/articles/a')
  expect(screen.getByRole('link', { name: 'GraphRAG 论文' })).toHaveAttribute('href', 'https://arxiv.org/abs/2404.16130')
  const comparison = screen.getByText('技术对照', { selector: 'summary' })
  fireEvent.click(comparison)
  expect(comparison.closest('details')).toHaveAttribute('open')
  expect(screen.getByText(/递归聚类/)).toBeVisible()
  expect(screen.queryByRole('link', { name: '技术对照' })).toBeNull()
  expect(screen.queryByRole('button', { name: '同步 GitHub 趋势' })).toBeNull()
  expect(streamNodeInsight).not.toHaveBeenCalled()
  expect(screen.getByTestId('location')).toHaveTextContent('?select=tag%3Agraphrag')
})

it('趋势分享保留聚焦和选中态，关闭节点后仍在趋势页', async () => {
  openView('trends', 'view=trends&focus=gh%3Aorg%2Frepo&select=gh%3Aorg%2Frepo')
  await screen.findByRole('region', { name: '节点详情' })
  expect(screen.getByRole('button', { name: '同步 GitHub 趋势' })).toBeInTheDocument()
  // 面板先提交到 DOM，随后 NodePanel 的 effect 才会发起解读请求。
  await waitFor(() => expect(streamNodeInsight).toHaveBeenCalledWith('gh:org/repo', expect.anything()))
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  expect(screen.getByTestId('location')).toHaveTextContent('?view=trends&focus=gh%3Aorg%2Frepo')
  fireEvent.click(screen.getByRole('button', { name: '退出聚焦' }))
  expect(screen.getByTestId('location').textContent).toBe('?view=trends')
})

it('窄屏即使裁剪了大量节点，也能看到深链选中的文章', async () => {
  vi.mocked(articleApi.getList).mockResolvedValue({ articles: Array.from({ length: 61 }, (_, i) =>
    ({ id: String(i), title: '文章' + i, status: 'published', tags: ['图谱'] })),
  })
  openView('mine', 'select=post%3A60')
  await waitFor(() => {
    const { nodes, selectedId } = vi.mocked(draw).mock.lastCall[1]
    expect(selectedId).toBe('post:60')
    expect(nodes).toHaveLength(60)
    expect(nodes.some(n => n.id === selectedId)).toBe(true)
  })
})
