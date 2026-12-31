import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import TrendingSidebar from './TrendingSidebar'

const item = { repo: 'org/project', rank: 1, stars: 1234, periodStars: 30, language: 'Go' }
const daily = { items: [item], fetchedAt: '2026-03-20T04:03:00Z', stale: false }
const weekly = {
  items: [{ ...item, rank: 4, periodStars: null }], fetchedAt: '2026-03-18T02:03:00Z', stale: true,
}
const nodes = [{ id: 'gh:Org/Project' }, { id: 'tag:my-blog', label: '站内文章', momentum: 1 }]
const button = name => screen.getByRole('button', { name })
const tab = name => screen.getByRole('tab', { name })

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })))
afterEach(() => vi.unstubAllGlobals())

it('日榜、周榜独立显示采集时间和名次，键盘切换，未知增量不按零显示', () => {
  const fly = vi.fn()
  render(<TrendingSidebar trends={{ daily, weekly }} nodes={nodes} flyToNode={fly} />)
  expect(screen.getByText(/03\/20 12:03/)).toBeVisible()
  expect(screen.getByText('#1')).toBeVisible()
  expect(screen.getByText(/\+30/)).toBeVisible()
  expect(button(/定位.*org\/project/)).toHaveAccessibleName(/\+30 Star/)
  fireEvent.click(button(/定位.*org\/project/))
  expect(fly).toHaveBeenCalledWith('gh:Org/Project')
  fireEvent.keyDown(tab(/今日/), { key: 'ArrowRight' })
  expect(tab(/本周/)).toHaveFocus()
  expect(screen.getByText(/03\/18 10:03/)).toBeVisible()
  expect(screen.getByText(/已过期/)).toBeVisible()
  expect(screen.getByText('#4')).toBeVisible()
  expect(screen.getByText(/增量未知/)).toBeVisible()
  expect(screen.queryByText(/\+0/)).toBeNull()
  fireEvent.keyDown(tab(/本周/), { key: 'Home' })
  expect(tab(/今日/)).toHaveAttribute('aria-selected', 'true')
})

it('保留未入图的官方项目，按排名展示前 10 项并能展开到 15，外部链接限定 GitHub', () => {
  const items = Array.from({ length: 16 }, (_, index) => ({
    ...item, repo: 'owner/project-' + (index + 1), rank: index + 1,
  })).reverse()
  items.push({ ...item, repo: 'https://example.org/bad' }, { ...item, repo: 'owner/..' })
  render(<TrendingSidebar trends={{ daily: { ...daily, items }, weekly }} nodes={nodes} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(10)
  const first = within(screen.getAllByRole('listitem')[0]).getByRole('link')
  expect(first).toHaveAttribute('href', 'https://github.com/owner/project-1')
  expect(first).toHaveAttribute('rel', expect.stringContaining('noreferrer'))
  expect(first).toHaveTextContent('未入图')
  fireEvent.click(button(/展开其余/))
  expect(screen.getAllByRole('listitem')).toHaveLength(15)
  expect(screen.getByText('#15')).toBeVisible()
  expect(screen.queryByText('#16')).toBeNull()
  fireEvent.click(button(/收起至前/))
  expect(screen.getAllByRole('listitem')).toHaveLength(10)
})

it('采集失败和空榜给出明确提示，不以图谱势能或旧节点身份冒充独立榜单', () => {
  const old = { id: 'gh:old/sample', github: { trending: { since: 'daily', rank: 2, periodStars: 8 } } }
  const { rerender } = render(<TrendingSidebar nodes={[...nodes, old]} trends={{
    daily: { items: [], fetchedAt: null, stale: true }, weekly: { ...daily, items: [] },
  }} />)
  expect(screen.getByText(/暂时无法获取/)).toBeVisible()
  expect(screen.queryByRole('list')).toBeNull()
  fireEvent.click(tab(/本周/))
  expect(screen.getByText(/暂无上榜项目/)).toBeVisible()
  rerender(<TrendingSidebar nodes={[...nodes, old]} />)
  fireEvent.click(tab(/今日/))
  expect(screen.getByText('old/sample')).toBeVisible()
  expect(screen.queryByText('站内文章')).toBeNull()
})

it('仅按本榜真实上榜快照绘制 Star 曲线并对比上次在榜，单点不推算变化', () => {
  const history = [
    { ts: 100, stars: 1000, rank: 1 }, { ts: 130, stars: 1100, rank: 5 }, { ts: 400, stars: 1234, rank: 1 },
  ]
  render(<TrendingSidebar nodes={nodes} trends={{
    daily: { ...daily, items: [{ ...item, history }] },
    weekly: { ...weekly, items: [{ ...item, history: [history[2]] }] },
  }} />)
  fireEvent.click(button(/历史/))
  expect(screen.getByText(/上升 4 位/)).toBeVisible()
  expect(screen.getByText(/\+134/)).toBeVisible()
  const graph = screen.getByRole('img', { name: /Star/ })
  const xs = graph.querySelector('polyline').getAttribute('points').split(' ').map(pt => Number(pt.split(',')[0]))
  expect(xs).toHaveLength(3)
  expect((xs[1] - xs[0]) / (xs[2] - xs[0])).toBeCloseTo(.1)
  fireEvent.click(tab(/本周/))
  fireEvent.click(button(/历史/))
  expect(screen.getByText(/历史样本不足/)).toBeVisible()
  expect(screen.getByText(/Star 总数 · 1,234/)).toBeVisible()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByText(/上升 4 位/)).toBeNull()
})

it('跳过无效样本，保留排名和 Star 回落的真实数值', () => {
  const history = [
    { ts: 100, stars: 1238, rank: 1 }, null, { ts: 200, stars: 1200 }, { ts: 400, stars: 1234, rank: 3 },
  ]
  render(<TrendingSidebar trends={{ daily: { ...daily, items: [{ ...item, rank: 3, history }] } }} />)
  fireEvent.click(button(/历史/))
  expect(screen.getByText(/下降 2 位 · Star -4/)).toBeVisible()
  expect(screen.getByRole('img')).toHaveAccessibleName(/2 次上榜采样/)
})

it('历史和榜单收起时立即停用内部链接，快速重开不丢失当前周期', () => {
  render(<TrendingSidebar nodes={nodes} trends={{ daily, weekly }} />)
  fireEvent.click(tab(/本周/))
  const history = button(/历史/)
  fireEvent.click(history)
  const panel = document.getElementById(history.getAttribute('aria-controls'))
  expect(panel).not.toHaveAttribute('inert')
  fireEvent.click(history)
  expect(panel).toHaveAttribute('inert')
  expect(screen.queryByRole('link', { name: 'org/project' })).toBeNull()
  const toggle = button(/飙升榜/)
  fireEvent.click(toggle)
  expect(screen.queryByRole('tab')).toBeNull()
  fireEvent.click(toggle)
  expect(tab(/本周/)).toHaveAttribute('aria-selected', 'true')
})

it('手机默认折叠，按 Escape 收起并恢复焦点，定位节点后归还画布空间', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const fly = vi.fn()
  render(<TrendingSidebar nodes={nodes} trends={{ daily, weekly }} flyToNode={fly} />)
  const toggle = button(/飙升榜/)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  fireEvent.keyDown(tab(/今日/), { key: 'Escape' })
  expect(toggle).toHaveFocus()
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  fireEvent.click(button(/定位.*org\/project/))
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(fly).toHaveBeenCalledTimes(1)
})
