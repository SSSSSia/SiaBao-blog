import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ArticleConcepts from './ArticleConcepts'

it('从文章打开真实概念节点，保留中文并编码特殊字符，不预取星图', () => {
  const network = vi.spyOn(window, 'fetch')
  const article = { id: 'a1', category: '语言', tags: ['C++', { name: 'C++' }, '中文'], status: 'published' }
  render(<MemoryRouter><ArticleConcepts article={article} /></MemoryRouter>)
  expect(screen.getByRole('link', { name: 'C++' })).toHaveAttribute('href', '/explore?select=tag%3Ac%2B%2B')
  expect(screen.getByRole('link', { name: '中文' })).toHaveAttribute('href', '/explore?select=' + encodeURIComponent('tag:中文'))
  expect(screen.getByRole('link', { name: '语言' })).toHaveAttribute('href', '/explore?select=' + encodeURIComponent('cat:语言'))
  expect(network).not.toHaveBeenCalled()
  network.mockRestore()
})

it('不提供草稿和空分类的跳转', () => {
  render(<MemoryRouter>
    <ArticleConcepts article={{ status: 'draft', tags: ['不可见'] }} />
    <ArticleConcepts article={{ status: 'published', category: '  ' }} />
  </MemoryRouter>)
  expect(screen.queryAllByRole('link')).toHaveLength(0)
})
