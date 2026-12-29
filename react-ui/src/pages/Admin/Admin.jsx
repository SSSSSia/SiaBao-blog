import { Outlet, Link, useNavigate, useLocation } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, BookOpen, Feather, FileText, Images, LayoutDashboard, Menu, Settings2, UserRound, X,
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges'
import { confirm } from '../../utils/confirmDialog.jsx'
import './Admin.css'

function Admin() {
  const { user } = useAuth()
  const { isAnyDirty, confirmLeave } = useUnsavedChanges()
  const navigate = useNavigate()
  const location = useLocation()
  const sidebarNavRef = useRef(null)
  const menuRef = useRef(null)
  const mainRef = useRef(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // 按前缀匹配高亮当前导航项，使 /admin/articles/:id/edit 也高亮「文章管理」
  const adminNavItems = [
    { path: '/admin/dashboard', label: '仪表盘', icon: LayoutDashboard },
    { path: '/admin/articles', label: '文章管理', icon: FileText },
    { path: '/admin/series', label: '专栏管理', icon: BookOpen },
    { path: '/admin/media', label: '资源管理', icon: Images },
    { path: '/admin/settings', label: '站点配置', icon: Settings2 },
  ]
  const isActive = (path) =>
    location.pathname === path || location.pathname.startsWith(`${path}/`)

  const toggleSidebar = () => {
    setSidebarOpen(prev => !prev)
  }

  const closeSidebar = () => {
    setSidebarOpen(false)
  }

  // 后台滚动发生在主内容容器，切换页面时独立复位，筛选和站内锚点保持原位。
  useLayoutEffect(() => {
    mainRef.current.scrollTop = 0
  }, [location.pathname])

  // 拦截侧边导航的点击事件
  useEffect(() => {
    const navElement = sidebarNavRef.current
    if (!navElement) return

    const handleNavClick = (e) => {
      // 检查是否有未保存的更改（来自 UnsavedChangesProvider）
      if (isAnyDirty()) {
        e.preventDefault()
        const targetLink = e.target.closest('a')
        if (!targetLink) return

        const targetPath = targetLink.getAttribute('href')

        confirmLeave(() => {
          closeSidebar()
          navigate(targetPath)
        })
      } else {
        // 移动端：点击导航链接后关闭侧边栏
        const targetLink = e.target.closest('a')
        if (targetLink && window.innerWidth <= 768) {
          closeSidebar()
        }
      }
    }

    navElement.addEventListener('click', handleNavClick)

    return () => {
      navElement.removeEventListener('click', handleNavClick)
    }
  }, [navigate, isAnyDirty, confirmLeave])

  // 移动端：侧边栏打开时禁止 body 滚动
  useEffect(() => {
    if (!sidebarOpen) return
    const desktop = window.matchMedia('(min-width: 769px)')
    const dismiss = event => {
      if (event.key === 'Escape') {
        closeSidebar()
        menuRef.current?.focus()
      }
    }
    document.body.classList.add('admin-sidebar-open')
    document.addEventListener('keydown', dismiss)
    desktop.addEventListener('change', closeSidebar)
    return () => {
      document.body.classList.remove('admin-sidebar-open')
      document.removeEventListener('keydown', dismiss)
      desktop.removeEventListener('change', closeSidebar)
    }
  }, [sidebarOpen])

  // 点击遮罩层关闭侧边栏
  const handleOverlayClick = () => {
    closeSidebar()
  }

  // 处理返回前台
  const handleBackToFrontend = () => {
    closeSidebar()
    confirm(
      '确定要返回前台吗？未保存的内容可能会丢失。',
      () => {
        navigate('/')
      }
    )
  }

  return (
    <div className="admin-layout">
      <a href="#admin-main" className="admin-skip">跳到主要内容</a>
      {/* 移动端切换按钮 */}
      <button
        ref={menuRef}
        className="admin-mobile-toggle"
        aria-controls="admin-sidebar"
        aria-expanded={sidebarOpen}
        onClick={toggleSidebar}
        type="button"
        aria-label={sidebarOpen ? '关闭菜单' : '打开菜单'}
      >
        {sidebarOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
      </button>

      {/* 遮罩层 */}
      <div
        className={`admin-overlay ${sidebarOpen ? 'admin-overlay-active' : ''}`}
        onClick={handleOverlayClick}
        aria-hidden="true"
      />

      <aside id="admin-sidebar" className={`admin-sidebar ${sidebarOpen ? 'admin-sidebar-open' : ''}`}>
        <div className="sidebar-header">
          <span className="sidebar-mark"><Feather size={21} aria-hidden="true" /></span>
          <span translate="no">SiaBao</span>
        </div>
        <p className="sidebar-label">管理后台</p>
        <nav className="sidebar-nav" aria-label="后台导航" ref={sidebarNavRef}>
          {adminNavItems.map(item => (
            <Link
              key={item.path}
              to={item.path}
              className="nav-item"
              aria-current={isActive(item.path) ? 'page' : undefined}
            >
              <item.icon size={18} aria-hidden="true" />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="sidebar-user">
          <span><UserRound size={18} aria-hidden="true" /></span>
          <strong title={user?.username}>{user?.username || '管理员'}</strong>
        </div>
        <button
          onClick={handleBackToFrontend}
          className="nav-back-to-frontend"
          type="button"
        >
          返回前台 <ArrowUpRight size={16} aria-hidden="true" />
        </button>
      </aside>
      <main ref={mainRef} id="admin-main" className="admin-main" tabIndex={-1} inert={sidebarOpen}>
        <Outlet />
      </main>
    </div>
  )
}

export default Admin
