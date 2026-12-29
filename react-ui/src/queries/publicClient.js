import { QueryClient } from '@tanstack/react-query'

// 仅存公开信息。后台请求和修订稿不经过这个客户端，也不向本机持久化搜索内容。
export const publicClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: false },
  },
})

const refreshKey = 'siabao-public-content-changed'

export function watchPublicChanges() {
  const refresh = event => {
    if (event.key === refreshKey) void publicClient.resetQueries()
  }
  window.addEventListener('storage', refresh)
  return () => window.removeEventListener('storage', refresh)
}

// 在成功写入之后废弃旧数据，包括还没返回的查询。其他标签页只收到变更时间。
export async function refreshAfter(request) {
  const result = await request
  void publicClient.resetQueries()
  try {
    localStorage.setItem(refreshKey, String(Date.now()))
  } catch {
    // 浏览器禁用存储时同一页面仍然刷新。
  }
  return result
}
