import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { AuthContext } from '../../contexts/AuthContext'
import ProtectedRoute from './ProtectedRoute'

function openProtectedPage(auth) {
  render(
    <MemoryRouter initialEntries={['/protected']}>
      <AuthContext.Provider value={auth}>
        <Routes>
          <Route
            path='/protected'
            element={<ProtectedRoute>受保护的内容</ProtectedRoute>}
          />
          <Route path='/admin/login' element={<h1>登录页</h1>} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>
  )
}

describe('ProtectedRoute 组件', () => {
  it('未登录时应该重定向到登录页', async () => {
    openProtectedPage({ isAuthenticated: false, isLoading: false })

    expect(await screen.findByRole('heading', { name: '登录页' })).toBeInTheDocument()
    expect(screen.queryByText('受保护的内容')).not.toBeInTheDocument()
  })

  it('已登录时应该显示受保护的内容', () => {
    openProtectedPage({ isAuthenticated: true, isLoading: false })

    expect(screen.getByText('受保护的内容')).toBeInTheDocument()
  })

  it('加载中时应该显示加载状态', () => {
    openProtectedPage({ isAuthenticated: false, isLoading: true })

    expect(screen.getByText(/加载中/)).toBeInTheDocument()
    expect(screen.queryByText('受保护的内容')).not.toBeInTheDocument()
    expect(screen.queryByText('登录页')).not.toBeInTheDocument()
  })
})
