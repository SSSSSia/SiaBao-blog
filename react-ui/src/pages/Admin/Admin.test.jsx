import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { UnsavedChangesProvider } from '../../providers/UnsavedChangesProvider'
import Admin from './Admin'

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { username: '编辑' } }) }))

it('在仪表盘底部切换后台页面后，主内容从顶部显示并高亮当前导航', () => {
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <UnsavedChangesProvider>
        <Routes>
          <Route path="/admin" element={<Admin />}>
            <Route path="dashboard" element={<h1>仪表盘</h1>} />
            <Route path="articles" element={<h1>文章管理</h1>} />
          </Route>
        </Routes>
      </UnsavedChangesProvider>
    </MemoryRouter>,
  )
  const main = screen.getByRole('main')
  main.scrollTop = 1200
  const link = screen.getByRole('link', { name: '文章管理' })
  fireEvent.click(link)
  expect(link).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('heading', { name: '文章管理' })).toBeVisible()
  expect(main.scrollTop).toBe(0)
})
