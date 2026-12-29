import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Explore from './index'

vi.mock('../../components/layout/Header', () => ({ default: () => null }))
vi.mock('../../components/layout/Footer', () => ({ default: () => null }))
vi.mock('./Constellation', () => ({ default: ({ view }) => <div>canvas-{view}</div> }))
vi.mock('./ReadingRoutes', () => ({ default: () => <div>主题路线</div> }))

it('可以从旧分享链接进入趋势图，再切换到知识图谱和阅读路线', () => {
  render(<MemoryRouter initialEntries={['/explore?focus=gh%3Aorg%2Frepo']}><Explore /></MemoryRouter>)
  expect(screen.getByText('canvas-trends')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '技术趋势' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('link', { name: '我的知识图谱' }))
  expect(screen.getByText('canvas-mine')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: '阅读路线' }))
  expect(screen.getByText('主题路线')).toBeInTheDocument()
  expect(screen.queryByText('canvas-mine')).toBeNull()
})
