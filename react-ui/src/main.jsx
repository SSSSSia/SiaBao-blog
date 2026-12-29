import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { publicClient, watchPublicChanges } from './queries/publicClient'
import './index.css'
import App from './App.jsx'

import { reloadFailedChunk } from './utils/retryLazy'

window.addEventListener('error', event => reloadFailedChunk(event.message))
window.addEventListener('unhandledrejection', event => reloadFailedChunk(event.reason?.message))

// Vite 预加载错误处理
window.addEventListener('vite:preloadError', (event) => {
  if (/Unable to preload CSS for/.test(event.payload?.message)) {
    // CSS 预加载失败不影响页面加载，CSS 会在 JS chunk 执行时自动导入
    event.preventDefault()
  }
  // JS chunk 预加载失败不调用 preventDefault()：
  // preventDefault 会让 Vite 将模块解析为 undefined，导致 React.lazy 报 TypeError
  // 错误会自然传播到 retryLazy 的 catch 处理器进行重试/刷新
})

const stopWatching = watchPublicChanges()
if (import.meta.hot) import.meta.hot.dispose(stopWatching)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={publicClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
