import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Explore from './index'

vi.mock('../../components/layout/Header', () => ({ default: () => null }))
vi.mock('../../components/layout/Footer', () => ({ default: () => null }))
vi.mock('./Constellation', () => ({ default: ({ view }) => <div>canvas-{view}</div> }))

it('旧分享链接仍能进入趋势图，视图仅保留知识图谱与技术趋势', () => {
  render(<MemoryRouter initialEntries={['/explore?focus=gh%3Aorg%2Frepo']}><Explore /></MemoryRouter>)
  expect(screen.getByText('canvas-trends')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '技术趋势' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('link', { name: '我的知识图谱' }))
  expect(screen.getByText('canvas-mine')).toBeInTheDocument()
  expect(screen.getAllByRole('link')).toHaveLength(2)
  fireEvent.click(screen.getByRole('link', { name: '技术趋势' }))
  expect(screen.getByText('canvas-trends')).toBeInTheDocument()
})

it('旧路线链接回到我的知识图谱', () => {
  render(<MemoryRouter initialEntries={['/explore?view=routes']}><Explore /></MemoryRouter>)
  expect(screen.getByText('canvas-mine')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '我的知识图谱' })).toHaveAttribute('aria-current', 'page')
})
