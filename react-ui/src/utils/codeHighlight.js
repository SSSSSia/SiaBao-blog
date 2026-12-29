import hljs from 'highlight.js/lib/core'
import 'highlight.js/styles/github.css'

// 明确列出语法模块，避免把完整语言库或用户输入的路径打进构建。
const grammars = new Map([
  ['bash', () => import('highlight.js/lib/languages/bash')],
  ['c', () => import('highlight.js/lib/languages/c')],
  ['cpp', () => import('highlight.js/lib/languages/cpp')],
  ['csharp', () => import('highlight.js/lib/languages/csharp')],
  ['css', () => import('highlight.js/lib/languages/css')],
  ['diff', () => import('highlight.js/lib/languages/diff')],
  ['dockerfile', () => import('highlight.js/lib/languages/dockerfile')],
  ['go', () => import('highlight.js/lib/languages/go')],
  ['http', () => import('highlight.js/lib/languages/http')],
  ['ini', () => import('highlight.js/lib/languages/ini')],
  ['java', () => import('highlight.js/lib/languages/java')],
  ['javascript', () => import('highlight.js/lib/languages/javascript')],
  ['json', () => import('highlight.js/lib/languages/json')],
  ['kotlin', () => import('highlight.js/lib/languages/kotlin')],
  ['lua', () => import('highlight.js/lib/languages/lua')],
  ['markdown', () => import('highlight.js/lib/languages/markdown')],
  ['nginx', () => import('highlight.js/lib/languages/nginx')],
  ['php', () => import('highlight.js/lib/languages/php')],
  ['powershell', () => import('highlight.js/lib/languages/powershell')],
  ['python', () => import('highlight.js/lib/languages/python')],
  ['ruby', () => import('highlight.js/lib/languages/ruby')],
  ['rust', () => import('highlight.js/lib/languages/rust')],
  ['shell', () => import('highlight.js/lib/languages/shell')],
  ['sql', () => import('highlight.js/lib/languages/sql')],
  ['swift', () => import('highlight.js/lib/languages/swift')],
  ['typescript', () => import('highlight.js/lib/languages/typescript')],
  ['xml', () => import('highlight.js/lib/languages/xml')],
  ['yaml', () => import('highlight.js/lib/languages/yaml')],
])
const aliases = new Map(Object.entries({
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  sh: 'bash', zsh: 'bash', console: 'shell', ps1: 'powershell', pwsh: 'powershell',
  py: 'python', rs: 'rust', toml: 'ini', yml: 'yaml', html: 'xml', svg: 'xml',
  md: 'markdown', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', docker: 'dockerfile',
  rb: 'ruby', golang: 'go', kt: 'kotlin', vue: 'xml', mysql: 'sql', jsonc: 'json',
}))

const canonical = name => aliases.get(name) || name

export async function loadHighlight(languages) {
  const required = new Set([...languages].map(canonical))
  await Promise.all([...required].map(async name => {
    const load = grammars.get(name)
    if (!load || hljs.getLanguage(name)) return
    try {
      const grammar = await load()
      if (!hljs.getLanguage(name)) hljs.registerLanguage(name, grammar.default)
    } catch {
      // 偶发的语法包下载失败不能阻止正文显示。
    }
  }))

  return (text, language) => {
    const name = canonical(language)
    if (!grammars.has(name) || !hljs.getLanguage(name)) return null
    try {
      return hljs.highlight(text, { language: name }).value
    } catch {
      return null
    }
  }
}
