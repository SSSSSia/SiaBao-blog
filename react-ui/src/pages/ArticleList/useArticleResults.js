import { useEffect, useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { articleApi } from '../../api/articles'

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
  return items.filter(item => item.status !== 'draft')
}

const nameOf = value => typeof value === 'string' ? value : value?.name

function createCatalog(articles) {
  const categories = new Map()
  const tags = new Map()
  const stats = new Map()
  function add(group, value) {
    const name = nameOf(value)
    if (!name) return
    if (!group.has(name)) {
      const slug = value.slug || name.toLowerCase().trim().replace(/\s+/g, '-')
      group.set(name, { id: name, name, slug, count: 0 })
    }
    group.get(name).count++
  }
  for (const item of articles) {
    add(categories, item.category)
    item.tags?.forEach(tag => add(tags, tag))
    stats.set(item.id, item.stats)
  }
  return { articles, categories: [...categories.values()], tags: [...tags.values()], stats }
}

function findFilter(values, key) {
  if (!key) return null
  return values?.find(item => item.name === key) || values?.find(item => item.slug === key)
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
  const selectedCategory = findFilter(catalog?.categories, category)
  const selectedTag = findFilter(catalog?.tags, tag)
  const categoryName = selectedCategory?.name || category
  const tagName = selectedTag?.name || tag
  const key = JSON.stringify([query, categoryName, tagName, attempt])

  useEffect(() => {
    let cancelled = false
    getPublished(null, () => cancelled).then(articles => {
      if (!cancelled) setCatalog(createCatalog(articles))
    }).catch(() => {
      if (!cancelled) setCatalog({ failed: true })
    })
    return () => { cancelled = true }
  }, [attempt])

  // 带筛选的旧链接先用侧栏元数据将 slug 还原成接口要求的原名。
  const waitForFilters = !!(category || tag) && !catalog?.articles
  useEffect(() => {
    if (!query || waitForFilters) return
    let cancelled = false
    const params = { q: query, category: categoryName, tags: tagName }
    getPublished(params, () => cancelled).then(articles => {
      if (!cancelled) setSearch({ key, articles })
    }).catch(() => {
      if (!cancelled) setSearch({ key, failed: true })
    })
    return () => { cancelled = true }
  }, [query, waitForFilters, categoryName, tagName, key])

  const current = query ? (search?.key === key ? search : null) : catalog
  const articles = useMemo(() => {
    if (!catalog?.articles || !current?.articles) return []
    const rows = current.articles.filter(item =>
      (!libraryIds || libraryIds.has(String(item.id))) &&
      (!categoryName || nameOf(item.category) === categoryName) &&
      (!tagName || item.tags?.some(tag => nameOf(tag) === tagName)),
    )
    const sorted = query ? rows.map(item => ({ ...item, stats: catalog.stats.get(item.id) || item.stats })) : rows
    const metric = sort === 'popular' ? 'views' : sort === 'liked' ? 'likes' : null
    return sorted.sort((a, b) => {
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
  }, [catalog, current, categoryName, tagName, query, libraryIds, sort, view])

  return {
    articles,
    categories: catalog?.categories,
    tags: catalog?.tags,
    selectedCategory,
    selectedTag,
    failed: catalog?.failed || current?.failed,
    loading: !catalog || !current,
    retry: () => {
      if (catalog?.failed) setCatalog(null)
      setAttempt(n => n + 1)
    },
  }
}
