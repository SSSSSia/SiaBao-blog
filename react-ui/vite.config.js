import { availableParallelism } from 'node:os'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react-swc'

// 只沿静态依赖检查入口和首页。正文增强必须由动态导入触发。
function checkHomeImports() {
  return {
    name: 'check-home-imports',
    apply: 'build',
    generateBundle(_, bundle) {
      const visited = new Set()
      const visit = chunk => {
        if (!chunk || chunk.type !== 'chunk' || visited.has(chunk.fileName)) return
        visited.add(chunk.fileName)
        const heavy = chunk.moduleIds.find(id =>
          /\/node_modules\/(marked|dompurify|highlight\.js|katex|mermaid)\//.test(id))
        if (heavy) this.error(`首页静态依赖包含正文资源：${heavy}（${chunk.fileName}）`)
        for (const name of chunk.imports) visit(bundle[name])
      }
      for (const chunk of Object.values(bundle)) {
        if (chunk.isEntry || chunk.facadeModuleId?.endsWith('/pages/Home/index.jsx')) visit(chunk)
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:9090'

  return {
    plugins: [react(), checkHomeImports()],
    assetsInclude: ['*.woff', '*.woff2', '*.ttf', '*.eot'],
    // 代理配置：将 /api 请求转发到 FastAPI 后端
    server: {
      proxy: {
        '^/(rss\\.xml|sitemap\\.xml|robots\\.txt)$': { target: apiProxyTarget, changeOrigin: true },
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
          // 不重写路径，保持 /api 前缀
        },
        '/public': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
    build: {
      // 确保 KaTeX 的字体文件被正确处理
      assetsInlineLimit: 4096,
      chunkSizeWarningLimit: 1500,
      reportCompressedSize: false,
      // 禁止在 HTML 中为 CSS 生成 <link rel="modulepreload"> 标签
      // CSS 会在 JS chunk 执行时自动导入，无需单独预加载
      modulePreload: {
        polyfill: true,
        resolveDependencies: (_filename, dependencies, { hostType }) => {
          if (hostType === 'html') {
            return dependencies.filter((dep) => !dep.endsWith('.css'))
          }
          return dependencies
        },
      },
      // 只固定 React 公共依赖，其余模块按实际导入关系拆分。
      // 手动合并 Mermaid 与 Markdown 的传递依赖会把它们带入首页入口。
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) {
              return 'react'
            }
          },
        },
      },
    },
    test: {
      // 多个 jsdom 同时计算可访问性树时会挤占渲染时间，限制并发以避免等待 DOM 超时。
      maxWorkers: Math.min(4, availableParallelism()),
      globals: true,
      environment: 'jsdom',
      setupFiles: './src/test/setup.js',
      css: true,
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json', 'html'],
      },
    },
  }
})
