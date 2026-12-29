import { useQuery } from '@tanstack/react-query'
import { publicClient } from '../../queries/publicClient'
import { seriesApi } from '../../api/series'

export const seriesPath = slug => '/series/' + encodeURIComponent(slug)
export const articlePath = (article, slug) =>
  (article.public_path || '/articles/' + encodeURIComponent(article.id)) + (slug ? '?series=' + encodeURIComponent(slug) : '')

export function published(items) {
  return Array.isArray(items)
    ? items.filter(item => item?.status === 'published' && item.id && item.title)
    : []
}

export function useSeriesCatalog(enabled = true) {
  const { data, isError, refetch } = useQuery({
    queryKey: ['series'],
    enabled,
    queryFn: async () => (await seriesApi.list())
      .map(series => ({ ...series, articles: published(series.articles) }))
      .filter(series => series.articles.length > 0),
  }, publicClient)

  return { items: enabled ? data ?? null : null, failed: isError, retry: () => refetch() }
}
