import { nameOf, tagsByName } from '../../utils/articleCatalog'

// 兼容旧的分类原名、标签原名和 slug。两个名称共用一个 slug 时保留可回读的原名。
export function resolveFilter(options, value) {
  if (!value) return null
  return options?.find(item => item.name === value)?.name ||
    options?.find(item => item.slug === value)?.name || value
}

export function filterParam(options, name) {
  if (!name) return null
  const slug = options?.find(item => item.name === name)?.slug
  return slug && resolveFilter(options, slug) === name ? slug : name
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

function byFrequency(counts) {
  return Array.from(counts, ([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name))
}

// 同一组内是替换，跨组是交集。每个数字表示保留另一组条件、选择当前项时能读到的篇数。
export function filterArticles(source, { category, tag }) {
  const categories = new Map()
  const tags = new Map()
  const articles = []
  for (const article of source) {
    const group = nameOf(article.category)
    const labels = tagsByName(article.tags)
    const inCategory = !category || group === category
    const hasTag = !tag || labels.has(tag)
    if (hasTag && group) categories.set(group, (categories.get(group) || 0) + 1)
    if (inCategory) {
      for (const label of labels.keys()) tags.set(label, (tags.get(label) || 0) + 1)
      if (hasTag) articles.push(article)
    }
  }
  return { articles, categories: byFrequency(categories), tags: byFrequency(tags) }
}
