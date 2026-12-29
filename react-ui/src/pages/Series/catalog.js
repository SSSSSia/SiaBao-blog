import { useEffect, useState } from 'react'
import { seriesApi } from '../../api/series'

export const seriesPath = slug => '/series/' + encodeURIComponent(slug)
export const articlePath = (article, slug) =>
  '/articles/' + encodeURIComponent(article.id) + (slug ? '?series=' + encodeURIComponent(slug) : '')

export function published(items) {
  return Array.isArray(items)
    ? items.filter(item => item?.status === 'published' && item.id && item.title)
    : []
}

export function useSeriesCatalog(enabled = true) {
  const [items, setItems] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    seriesApi.list().then(data => {
      if (cancelled) return
      const visible = data
        .map(series => ({ ...series, articles: published(series.articles) }))
        .filter(series => series.articles.length > 0)
      setItems(visible)
    }).catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => { cancelled = true }
  }, [attempt, enabled])

  return {
    items, failed,
    retry: () => { setFailed(false); setAttempt(count => count + 1) },
  }
}
