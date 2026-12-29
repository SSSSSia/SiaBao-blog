import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { seriesApi } from '../../api/series'
import { articleApi } from '../../api/articles'
import { setArticleRead } from '../../utils/readingLibrary'
import ReadingRoutes from './ReadingRoutes'

const posts = [
  { id: 'a', title: 'GraphRAG 构建', status: 'published', tags: ['GraphRAG'] },
  { id: 'b', title: 'GraphRAG 查询', status: 'published', tags: ['GraphRAG'] },
]
beforeEach(() => {
  vi.spyOn(articleApi, 'getList').mockResolvedValue({ articles: posts, total: 2 })
  vi.spyOn(seriesApi, 'list').mockResolvedValue([])
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('没有已发布专栏时也能从概念进入公开文章和星图', async () => {
  render(<MemoryRouter><ReadingRoutes /></MemoryRouter>)
  expect(await screen.findByRole('link', { name: /GraphRAG 构建/ })).toHaveAttribute('href', '/articles/a')
  expect(screen.getByRole('link', { name: /GraphRAG 查询/ })).toHaveAttribute('href', '/articles/b')
  expect(screen.getByRole('link', { name: /进入图谱/ })).toHaveAttribute('href', '/explore?select=tag%3Agraphrag')
  expect(screen.getByRole('link', { name: /GraphRAG 论文/ })).toHaveAttribute('href', 'https://arxiv.org/abs/2404.16130')
})

it('有专栏按作者顺序并显示阅读进度，不展示下线文章，保留专栏上下文', async () => {
  setArticleRead('b', true)
  vi.mocked(seriesApi.list).mockResolvedValue([{ slug: 'rag', title: 'RAG 专栏',
    articles: [posts[1], { id: 'missing', title: '已下线' }, posts[0]] }])
  render(<MemoryRouter><ReadingRoutes /></MemoryRouter>)
  expect(await screen.findByRole('link', { name: /RAG 专栏/ })).toHaveAttribute('href', '/series/rag')
  expect(screen.queryByText('已下线')).toBeNull()
  expect(screen.getByText(/已读 1 \/ 2/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /GraphRAG 查询/ })).toHaveAttribute('href', '/articles/b?series=rag')
  expect(screen.getAllByRole('link', { name: /GraphRAG (查询|构建)/ })[0]).toHaveTextContent('查询')
})

it('长路线默认展示前几篇和续读入口，并可展开剩余文章', async () => {
  const articles = Array.from({ length: 6 }, (_, i) => ({ ...posts[0], id: String(i), title: '索引 ' + i }))
  vi.mocked(articleApi.getList).mockResolvedValue({ articles, total: 6 })
  render(<MemoryRouter><ReadingRoutes /></MemoryRouter>)
  const toggle = await screen.findByRole('button', { name: /展开剩余/ })
  expect(screen.queryByText('索引 5')).toBeNull()
  fireEvent.click(toggle)
  expect(screen.getByRole('link', { name: /索引 5/ })).toHaveAttribute('href', '/articles/5')
})
