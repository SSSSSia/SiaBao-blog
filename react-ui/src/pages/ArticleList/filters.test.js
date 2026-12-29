import { createCatalog } from '../../utils/articleCatalog'
import { filterArticles, filterParam, resolveFilter } from './filters'

const source = [
  { id: 'a', category: 'HippoRAG', tags: ['RAG', 'Knowledge Graph', 'RAG'] },
  { id: 'b', category: 'HippoRAG', tags: ['RAG'] },
  { id: 'c', category: 'RAG', tags: ['RAG'] },
  { id: 'd', category: { name: '语言', slug: 'langs' }, tags: [{ name: 'C++' }, 'Rust'] },
  { id: 'e', category: '', tags: null },
]

it('分类与标签分别统计篇数，同篇重复标签只算一次，未分类文章仍可阅读', () => {
  const { categories, tags, articles } = filterArticles(source, {})
  expect(articles).toEqual(source)
  expect(categories[0]).toEqual({ name: 'HippoRAG', count: 2 })
  expect(categories).toContainEqual({ name: 'RAG', count: 1 })
  expect(tags[0]).toEqual({ name: 'RAG', count: 3 })
  expect(createCatalog(source).tags.find(item => item.name === 'RAG').count).toBe(3)
  expect(tags).toContainEqual({ name: 'C++', count: 1 })
})

it('两组互相限定可选项，每项显示切换到它时的文章数', () => {
  const { categories, tags, articles } = filterArticles(source, { category: 'HippoRAG', tag: 'RAG' })
  expect(categories).toEqual([{ name: 'HippoRAG', count: 2 }, { name: 'RAG', count: 1 }])
  expect(tags).toEqual([{ name: 'RAG', count: 2 }, { name: 'Knowledge Graph', count: 1 }])
  expect(articles.map(a => a.id)).toEqual(['a', 'b'])
  expect(filterArticles(source, { category: '语言', tag: 'RAG' }).articles).toHaveLength(0)
})

it('保留旧链接里的别名、原名、特殊字符与无效条件，同名链接冲突时仍能区分', () => {
  const { categories, tags } = createCatalog(source)
  expect(resolveFilter(categories, 'langs')).toBe('语言')
  expect(resolveFilter(tags, 'knowledge-graph')).toBe('Knowledge Graph')
  expect(resolveFilter(tags, 'C++')).toBe('C++')
  expect(filterParam(tags, 'C++')).toBe('c++')
  expect(resolveFilter(tags, '不存在')).toBe('不存在')
  const collision = createCatalog([{ tags: ['Go Lang', 'go-lang', 'Go', 'GO'] }]).tags
  for (const { name } of collision) {
    expect(resolveFilter(collision, filterParam(collision, name))).toBe(name)
  }
})
