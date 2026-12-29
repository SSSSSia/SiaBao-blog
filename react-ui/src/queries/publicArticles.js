import { useQuery } from '@tanstack/react-query'
import { articleApi } from '../api/articles'
import { createCatalog } from '../utils/articleCatalog'
import { publicClient } from './publicClient'

// 每个批次只下载元数据，直到服务器给出的总数。页间有增删时同一 id 只展示一次。
export async function loadPublished(query = '') {
  const rows = new Map()
  let received = 0
  for (let page = 1; ; page++) {
    const params = { status: 'published', page, pageSize: 1000 }
    const { articles, total } = query
      ? await articleApi.search({ ...params, q: query })
      : await articleApi.getList(params)
    for (const item of articles) {
      if (item?.status === 'published' && item.id != null) rows.set(item.id, item)
    }
    received += articles.length
    if (!articles.length || !(received < total)) break
  }
  return [...rows.values()]
}

const catalogOptions = {
  queryKey: ['articles', 'catalog'],
  queryFn: async () => createCatalog(await loadPublished()),
}

export function usePublicCatalog(enabled = true) {
  return useQuery({ ...catalogOptions, enabled }, publicClient)
}

export function fetchPublicCatalog(force = false) {
  return publicClient.fetchQuery(force ? { ...catalogOptions, staleTime: 0 } : catalogOptions)
}

export function usePublicSearch(query) {
  return useQuery({
    queryKey: ['articles', 'search', query],
    queryFn: () => loadPublished(query),
    enabled: !!query,
    gcTime: 60_000,
  }, publicClient)
}
