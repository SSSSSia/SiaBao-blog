import { useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { articleApi } from '../../api/articles'
import { createCatalog } from '../../utils/articleCatalog'
import { filterArticles, filterParam, resolveFilter } from './filters'

// 列表、侧栏和排序共用一份公开元数据。搜索接口返回的统计量是占位值。
async function getPublished(query, cancelled) {
  const items = []
  const fetchPage = query ? articleApi.search : articleApi.getList
  for (let page = 1; ; page++) {
    const { articles, total } = await fetchPage({ ...query, status: 'published', page, pageSize: 1000 })
    if (cancelled()) return []
    items.push(...articles)
    if (!articles.length || !(items.length < total)) break
  }
  return items.filter(item => item.status === 'published')
}

function publishedDate(item) {
  return item.publishedAt || item.published_at || item.updatedAt || item.updated_at || null
}

export function monthLabel(item) {
  const date = dayjs(publishedDate(item))
  return date.isValid() ? date.format('YYYY 年 M 月') : '日期未知'
}

export default function useArticleResults({ query, category, tag, sort, view, libraryIds }) {
  const [catalog, setCatalog] = useState(null)
  const [search, setSearch] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const selectedCategory = resolveFilter(catalog?.categories, category)
  const selectedTag = resolveFilter(catalog?.tags, tag)
  const key = JSON.stringify([query, attempt])

  useEffect(() => {
    let cancelled = false
    getPublished(null, () => cancelled).then(articles => {
      if (!cancelled) setCatalog(createCatalog(articles))
    }).catch(() => {
      if (!cancelled) setCatalog({ failed: true })
    })
    return () => { cancelled = true }
  }, [attempt])

  // 每个关键词仅加载一次完整命中集，切换分类和标签可直接重算篇数，不重复请求正文搜索。
  useEffect(() => {
    if (!query) return
    let cancelled = false
    getPublished({ q: query }, () => cancelled).then(articles => {
      if (!cancelled) setSearch({ key, articles })
    }).catch(() => {
      if (!cancelled) setSearch({ key, failed: true })
    })
    return () => { cancelled = true }
  }, [query, key])

  const current = query ? (search?.key === key ? search : null) : catalog
  const source = useMemo(() => {
    if (!catalog?.articles || !current?.articles) return []
    const rows = current.articles.filter(item => catalog.stats.has(item.id) &&
      (!libraryIds || libraryIds.has(String(item.id))))
    return query ? rows.map(item => ({ ...item, stats: catalog.stats.get(item.id) || item.stats })) : rows
  }, [catalog, current, libraryIds, query])

  const selection = useMemo(() => ({ category: selectedCategory, tag: selectedTag }),
    [selectedCategory, selectedTag])
  const filtered = useMemo(() => filterArticles(source, selection), [source, selection])
  const articles = useMemo(() => {
    const metric = sort === 'popular' ? 'views' : sort === 'liked' ? 'likes' : null
    return [...filtered.articles].sort((a, b) => {
      // 时间轴始终按年月倒序，阅读量和点赞数只影响同一个月内的顺序。
      const timeA = dayjs(publishedDate(a))
      const timeB = dayjs(publishedDate(b))
      if (view === 'timeline' && metric) {
        const monthDiff = (timeB.startOf('month').valueOf() || 0) - (timeA.startOf('month').valueOf() || 0)
        if (monthDiff) return monthDiff
      }
      const diff = metric ? (b.stats?.[metric] || 0) - (a.stats?.[metric] || 0) : 0
      return diff || (timeB.valueOf() || 0) - (timeA.valueOf() || 0)
    })
  }, [filtered.articles, sort, view])

  function paramsFor(changes) {
    const params = {}
    if ('category' in changes) params.category = filterParam(catalog?.categories, changes.category)
    if ('tag' in changes) params.tag = filterParam(catalog?.tags, changes.tag)
    return params
  }

  return {
    articles, source, selection, paramsFor,
    categories: filtered.categories,
    tags: filtered.tags,
    failed: catalog?.failed || current?.failed,
    loading: !catalog || !current,
    retry: () => {
      if (catalog?.failed) setCatalog(null)
      setAttempt(n => n + 1)
    },
  }
}
