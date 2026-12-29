import { build } from 'esbuild'

// 和浏览器共用同一份 Markdown 编译器，嵌入式运行时只接收字符串，不运行文章里的脚本。
await build({
  stdin: {
    contents: `
      import { compileMarkdown } from './src/utils/markdownCore.js'
      export const render = source => compileMarkdown(source).render()
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'neutral',
  format: 'iife',
  globalName: 'Publication',
  target: 'es2022',
  minify: true,
  outfile: 'dist/_server/markdown.js',
})
