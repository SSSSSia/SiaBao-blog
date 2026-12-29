function nameOf(value) {
  return (typeof value === 'string' ? value : value?.name)?.trim()
}

// 正文和星图共用同一套节点 ID，无需每次阅读都请求整张星图。
export function conceptsFor(article) {
  if (article?.status !== 'published') return []
  const concepts = new Map()
  for (const tag of article.tags || []) {
    const name = nameOf(tag)
    if (!name) continue
    const key = name.toLowerCase()
    concepts.set(key, { id: 'tag:' + key, label: name })
  }
  const category = nameOf(article.category)
  if (category && !concepts.has(category.toLowerCase())) {
    concepts.set(category.toLowerCase(), { id: 'cat:' + category, label: category })
  }
  return [...concepts.values()]
}

export const conceptPath = id => '/explore?select=' + encodeURIComponent(id)
