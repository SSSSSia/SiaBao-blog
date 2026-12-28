// 只拆分字面量，服务端返回的正文（包括代码和 HTML）均作为文本节点渲染。
export default function SearchHighlight({ text, query }) {
  const term = query?.trim()
  if (!term || !text) return text
  const pattern = new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
  return text.split(pattern).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)
}
