import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { articleApi } from '../../api/articles'
import { exploreApi, streamNodeInsight } from '../../api/explore'
import { draw } from './constellation/render'
import Constellation from './Constellation'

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

it('收起分类时整个内容区不可操作，再展开保留筛选结果', async () => {
  openView('mine', '')
  const toggle = await screen.findByRole('button', { name: '展开分类图例' })
  const body = document.getElementById(toggle.getAttribute('aria-controls'))
  expect(body).toHaveAttribute('inert')
  fireEvent.click(toggle)
  expect(body).not.toHaveAttribute('inert')
  const item = body.querySelector('button')
  fireEvent.click(item)
  expect(item).toHaveAttribute('aria-pressed', 'false')
  expect(body).toContainElement(screen.getByRole('button', { name: '显示全部' }))
  fireEvent.click(toggle)
  expect(body).toHaveAttribute('inert')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(localStorage.getItem('explore_legend_collapsed')).toBe('1')
  fireEvent.click(toggle)
  expect(item).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(screen.getByRole('button', { name: '显示全部' }))
  expect(item).toHaveAttribute('aria-pressed', 'true')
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
