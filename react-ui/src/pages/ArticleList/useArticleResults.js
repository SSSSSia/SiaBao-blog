import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { usePublicCatalog, usePublicSearch } from '../../queries/publicArticles'
import { filterArticles, filterParam, resolveFilter } from './filters'

function publishedDate(item) {
  return item.publishedAt || item.published_at || item.updatedAt || item.updated_at || null
}

export function monthLabel(item) {
  const date = dayjs(publishedDate(item))
  return date.isValid() ? date.format('YYYY 年 M 月') : '日期未知'
}

export default function useArticleResults({ query, category, tag, sort, view, libraryIds }) {
  const catalogQuery = usePublicCatalog()
  const searchQuery = usePublicSearch(query)
  const catalog = catalogQuery.data
  const selectedCategory = resolveFilter(catalog?.categories, category)
  const selectedTag = resolveFilter(catalog?.tags, tag)
  const failed = catalogQuery.isError || (!!query && searchQuery.isError)
  const loading = catalogQuery.isPending || (!!query && searchQuery.isPending)
  // 换词期间继续展示上一次命中片段，避免先清空列表再插入结果。首屏没有旧结果。
  const [previous, setPrevious] = useState(null)
  if (!loading && !failed && (previous?.query !== query || previous?.data !== searchQuery.data)) {
    setPrevious({ query, data: searchQuery.data })
  }
  const updating = loading && !!previous && !!catalog && !failed
  const resultQuery = updating ? previous.query : query
  const matches = updating ? previous.data : searchQuery.data
  const source = useMemo(() => {
    if (!catalog) return []
    // 搜索仅提供命中片段；以公开目录确认文章仍存在，并补上实际浏览和点赞统计。
    const rows = resultQuery ? (matches || []).filter(item => catalog.stats.has(item.id))
      .map(item => ({ ...item, stats: catalog.stats.get(item.id) || item.stats })) : catalog.articles
    return libraryIds ? rows.filter(item => libraryIds.has(String(item.id))) : rows
  }, [catalog, matches, libraryIds, resultQuery])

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
    failed, loading, updating, resultQuery,
    retry: () => {
      if (catalogQuery.isError) void catalogQuery.refetch()
      if (query && searchQuery.isError) void searchQuery.refetch()
    },
  }
}
