import { articleApi } from '../../api/articles'
import { exploreApi } from '../../api/explore'
import { conceptsFor } from './concepts'

export function resolveView(params) {
  const view = params.get('view')
  if (view === 'routes' || view === 'trends') return view
  // 兼容旧版 GitHub 和策展节点的分享链接。
  const target = params.get('focus') || params.get('select')
  return target && !/^(cat|tag|post):/.test(target) ? 'trends' : 'mine'
}

export function resolveNodeId(id, nodes) {
  if (!id || nodes.some(node => node.id === id)) return id
  // 同名分类和标签合并时，旧分类链接仍可到达对应概念。
  if (id.startsWith('cat:')) {
    const tag = 'tag:' + id.slice(4).toLowerCase()
    if (nodes.some(node => node.id === tag)) return tag
  }
  return null
}

export async function publishedArticles() {
  const articles = []
  for (let page = 1; ; page++) {
    const data = await articleApi.getList({ status: 'published', page, pageSize: 1000 })
    articles.push(...data.articles)
    if (!data.articles.length || !(articles.length < data.total)) break
  }
  return articles.filter(item => item.status === 'published' && item.id)
}

function groupByConcept(articles) {
  const groups = new Map()
  for (const item of articles) {
    for (const { id, label } of conceptsFor(item)) {
      if (!groups.has(id)) groups.set(id, { id, title: label, articles: [] })
      groups.get(id).articles.push(item)
    }
  }
  return [...groups.values()].sort((a, b) => b.articles.length - a.articles.length)
}

export function readingGroups(articles) {
  const published = articles.filter(a => a.status === 'published')
  const sorted = published.sort((a, b) =>
    String(a.published_at || '').localeCompare(String(b.published_at || '')))
  const seen = new Set()
  const groups = groupByConcept(sorted).filter(group => {
    const key = JSON.stringify(group.articles.map(a => a.id))
    if (seen.has(key) || group.articles.length < 2) return false
    seen.add(key)
    return true
  })
  if (groups.length || !sorted.length) return groups
  return [{ title: '按发布时间阅读', articles: sorted }]
}

function personalGraph(articles, technical) {
  const remote = new Map(technical?.nodes?.map(node => [node.id, node]))
  const groups = groupByConcept(articles)
  const nodes = []
  const edges = []
  for (const { id, title, articles: related } of groups) {
    // 热门趋势有节点上限，知识图谱仍应能展示冷门标签及其全部文章。
    const source = remote.get(id)
    nodes.push({
      id, label: title, category: '概念', sources: ['blog'],
      blog: { articleCount: related.length, articles: related },
      weight: source?.weight || .5, momentum: source?.momentum || 0,
      insightSupported: !!source,
    })
    for (const item of related) {
      edges.push({ source: 'post:' + item.id, target: id, strength: .42 })
    }
  }
  for (const article of articles) {
    nodes.push({
      id: 'post:' + article.id, label: article.title, category: '文章', sources: ['blog'],
      blog: { articleCount: 1, articles: [article] },
      weight: .2, momentum: 0, insightSupported: false,
    })
  }
  return { nodes, edges, meta: { nodeCount: nodes.length, edgeCount: edges.length, articleCount: articles.length } }
}

function trendsGraph(articles, graph) {
  // 用当前公开列表校正缓存快照，避免下线或改标题后出现过期链接。
  const byId = new Map(articles.map(a => [a.id, a]))
  const nodes = []
  for (const node of graph.nodes) {
    if (!node.blog) {
      nodes.push(node)
      continue
    }
    const related = node.id.startsWith('cat:')
      ? articles.filter(a => a.category === node.id.slice(4))
      : (node.blog.articles || []).map(a => byId.get(a.id)).filter(Boolean)
    if (!related.length && node.sources?.every(s => s === 'blog')) continue
    const blog = related.length ? { ...node.blog, articleCount: related.length, articles: related } : null
    nodes.push({ ...node, blog })
  }
  const ids = new Set(nodes.map(node => node.id))
  const edges = graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target))
  return { nodes, edges, meta: { ...graph.meta, nodeCount: nodes.length, edgeCount: edges.length } }
}

export async function loadExploreGraph(view, force = false) {
  const trends = view === 'trends'
  const snapshot = exploreApi.getGraph({ force }).then(result => result.graph)
  const [articles, graph] = await Promise.all([
    trends ? publishedArticles().catch(() => []) : publishedArticles(),
    trends ? snapshot : snapshot.catch(() => null),
  ])
  return trends ? trendsGraph(articles, graph) : personalGraph(articles, graph)
}
