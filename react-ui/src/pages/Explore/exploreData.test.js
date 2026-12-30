import { articleApi } from '../../api/articles'
import { exploreApi } from '../../api/explore'
import { loadExploreGraph, resolveView, resolveNodeId } from './exploreData'

const current = { id: 'new', title: 'GraphRAG 查询', tags: ['GraphRAG', '新标签'], category: 'GraphRAG', status: 'published', published_at: '2025-03-01' }
const older = { ...current, id: 'old', title: 'GraphRAG 索引', tags: ['GraphRAG'], published_at: '2025-01-01' }
const draft = { ...current, id: 'draft', title: '草稿', tags: ['draft'], status: 'draft' }
const technical = {
  nodes: [
    { id: 'tag:graphrag', sources: ['blog'], blog: { articles: [{id: 'new', title:'旧标题'}, draft] } },
    { id: 'gh:org/repo', github: { repo: 'org/repo' }, sources: ['github'] },
    { id: 'tag:removed', sources: ['blog'], blog: { articles: [{ id:'removed' }] } },
  ],
  edges: [{ source: 'tag:removed', target: 'gh:org/repo' }],
  meta: { githubEnabled: true },
}

beforeEach(() => {
  vi.spyOn(articleApi, 'getList').mockResolvedValue({ articles: [current, older, draft], total: 3 })
  vi.spyOn(exploreApi, 'getGraph').mockResolvedValue({ graph: technical })
})
afterEach(() => vi.restoreAllMocks())

it('官方日榜保留未入图项目，与星图生成时间及个人图谱独立', async () => {
  const daily = { items: [{ repo: 'org/missing', rank: 6 }], stale: true, fetchedAt: '2026-12-01T12:00:00Z' }
  exploreApi.getGraph.mockResolvedValue({ graph: technical, trends: { daily } })
  const result = await loadExploreGraph('trends')
  expect(result.meta.trends.daily).toEqual(daily)
  expect(result.nodes.some(n => n.github?.repo === 'org/missing')).toBe(false)
  expect((await loadExploreGraph('mine')).meta.trends).toBeUndefined()
})

it('站内图谱保留所有公开概念、文章和关联边，文章可反向定位被趋势图裁剪掉的节点', async () => {
  const { nodes, edges } = await loadExploreGraph('mine')
  expect(articleApi.getList).toHaveBeenCalledWith(expect.objectContaining({ status: 'published' }))
  expect(nodes.find(n => n.id === 'tag:graphrag')?.blog.articles).toEqual([current, older])
  expect(nodes.find(n => n.id === 'tag:新标签')?.insightSupported).toBe(false)
  expect(nodes.find(n => n.id === 'tag:graphrag')?.insightSupported).toBe(true)
  expect(nodes.some(n => n.id === 'tag:draft' || n.github)).toBe(false)
  expect(edges).toContainEqual(expect.objectContaining({ source: 'post:new', target: 'tag:新标签' }))
  expect(resolveNodeId('cat:GraphRAG', nodes)).toBe('tag:graphrag')
})

it('趋势图保留 GitHub 与 AI 支持，剔除已下线的文章和悬空边', async () => {
  const { nodes, edges } = await loadExploreGraph('trends', true)
  expect(exploreApi.getGraph).toHaveBeenCalledWith({ force: true })
  expect(nodes.find(n => n.id === 'gh:org/repo')?.github.repo).toBe('org/repo')
  expect(nodes.find(n => n.id === 'tag:graphrag')?.blog.articles).toEqual([current])
  expect(nodes.some(n => n.id === 'tag:removed')).toBe(false)
  expect(edges).toEqual([])
})

it('趋势暂不可用时仍能浏览自己的图谱', async () => {
  vi.mocked(exploreApi.getGraph).mockRejectedValue(new Error('断网'))
  const { nodes } = await loadExploreGraph('mine')
  expect(nodes.some(n => n.id === 'post:old')).toBe(true)
  await expect(loadExploreGraph('trends')).rejects.toThrow()
})

it('旧链接和新视图明确分流', () => {
  const view = query => resolveView(new URLSearchParams(query))
  expect(view('select=gh%3Aorg%2Frepo')).toBe('trends')
  expect(view('focus=react-19')).toBe('trends')
  expect(view('view=trends&select=tag%3Arag')).toBe('trends')
  expect(view('focus=cat%3AGraphRAG')).toBe('mine')
  expect(view('select=tag%3Arust')).toBe('mine')
  expect(view('view=routes')).toBe('mine')
})
