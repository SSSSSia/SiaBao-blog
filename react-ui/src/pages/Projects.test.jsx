import { render, screen, within } from '@testing-library/react'
import Projects from './Projects'

vi.mock('../components/layout/Header', () => ({ default: () => null }))
vi.mock('../components/layout/Footer', () => ({ default: () => null }))

it('项目页每个作品都有用途说明和对应的公开仓库入口', () => {
  render(<Projects />)
  const main = within(screen.getByRole('main'))
  expect(main.getByRole('heading', { level: 1, name: '项目' })).toBeInTheDocument()
  const works = main.getAllByRole('article')
  expect(works).toHaveLength(4)
  const projects = [
    ['CadAgent', /FreeCAD/, /CadQuery/],
    ['PDF-Bilingual-Reader', /左右对照/, /OCR/],
    ['YesBoss', /并行/, /人工审批/],
    ['SiaBao-blog', /博客/, /FastAPI/],
  ]
  projects.forEach(([name, description, feature], i) => {
    const work = within(works[i])
    expect(work.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    expect(works[i]).toHaveTextContent(description)
    expect(works[i]).toHaveTextContent(feature)
    const source = work.getByRole('link', { name: new RegExp(name) })
    expect(source).toHaveAttribute('href', 'https://github.com/SSSSSia/' + name)
    expect(source).toHaveAttribute('target', '_blank')
    expect(source).toHaveAttribute('rel', 'noopener noreferrer')
  })
})

it('提供访问作者 GitHub 主页的入口', () => {
  render(<Projects />)
  expect(screen.getByRole('link', { name: /SSSSSia/ })).toHaveAttribute('href', 'https://github.com/SSSSSia')
})
