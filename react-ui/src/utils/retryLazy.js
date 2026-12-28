import { lazy } from 'react'

const CHUNK_RETRY_KEY = 'chunk-reload-retried'
const CHUNK_LOAD_PATTERN = /Failed to fetch dynamically imported module/

// 只有能跨刷新保存标记时才允许自动刷新，避免隐私模式陷入死循环。
export function reloadFailedChunk(message) {
  if (!CHUNK_LOAD_PATTERN.test(message)) return false
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RETRY_KEY))
    if (last && Date.now() - last < 10000) return false
    sessionStorage.setItem(CHUNK_RETRY_KEY, String(Date.now()))
  } catch {
    return false
  }
  window.location.reload()
  return true
}

export function retryLazy(importFn) {
  return lazy(async () => {
    try {
      return await importFn()
    } catch (error) {
      if (!CHUNK_LOAD_PATTERN.test(error?.message)) throw error
      // 旧资源失效或网络瞬断时先重试，再由统一的刷新保护处理。
      await new Promise(resolve => setTimeout(resolve, 500))
      try {
        return await importFn()
      } catch (retryError) {
        reloadFailedChunk(retryError?.message)
        throw retryError
      }
    }
  })
}
