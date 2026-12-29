export const nameOf = value => typeof value === 'string' ? value : value?.name

// 同一篇文章的同名标签只记一次，保留标签对象提供的链接标识。
export function tagsByName(tags) {
  const unique = new Map()
  for (const tag of tags || []) {
    const name = nameOf(tag)
    if (name && (!unique.has(name) || tag.slug)) unique.set(name, tag)
  }
  return unique
}

export function createCatalog(articles) {
  const categories = new Map()
  const tags = new Map()
  const stats = new Map()
  function add(group, value) {
    const name = nameOf(value)
    if (!name) return
    if (!group.has(name)) {
      const slug = value.slug || name.toLowerCase().trim().replace(/\s+/g, '-')
      group.set(name, { id: name, name, slug, count: 0 })
    }
    group.get(name).count++
  }
  for (const item of articles) {
    add(categories, item.category)
    tagsByName(item.tags).forEach(tag => add(tags, tag))
    stats.set(item.id, item.stats)
  }
  return { articles, categories: [...categories.values()], tags: [...tags.values()], stats }
}
