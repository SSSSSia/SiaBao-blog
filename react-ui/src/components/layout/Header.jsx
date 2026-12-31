import { Link, useLocation } from 'react-router-dom'
import { Menu, Moon, Search, Sun, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTheme } from '../../hooks/useTheme'
import { useMobilePanel } from '../../hooks/useMobilePanel'
import QuickSearch from './QuickSearch'
import './Header.css'

const navLinks = [
  { path: '/', label: '首页' },
  { path: '/articles', label: '文章' },
  { path: '/series', label: '专栏' },
  { path: '/explore', label: '探索' },
  { path: '/projects', label: '项目' },
  { path: '/about', label: '关于' },
]

// 公开页面分别挂载 Header，只在同一次路由切换中传递旧细线的实际位置。
let previousLine

function useNavUnderline(path) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const from = previousLine
    previousLine = null
    const line = ref.current
    if (!line?.animate) return
    const link = line.parentElement

    const skipMotion = window.matchMedia?.('(max-width: 768px), (prefers-reduced-motion: reduce)').matches
    if (from && from.path !== path && !skipMotion) {
      const { left, width } = line.getBoundingClientRect()
      if (width) line.animate([
        { transform: `translateX(${from.left - left}px) scaleX(${from.width / width})` },
        { transform: 'none' },
      ], { duration: 280, easing: 'cubic-bezier(.22, .61, .36, 1)' })
    }
    return () => {
      // 在卸载前读数，快速连续点击时可从动画中途接着滑动。
      // 如果外层 Header 被复用，细线可能已移除，仍可测量原链接。
      const { left, width } = (line.isConnected ? line : link).getBoundingClientRect()
      if (!width) return
      const snapshot = { path, left, width }
      previousLine = snapshot
      queueMicrotask(() => {
        if (previousLine === snapshot) previousLine = null
      })
    }
  }, [path])
  return ref
}

export default function Header() {
  const { theme, setPreference } = useTheme()
  const dark = theme === 'dark'
  const themeAction = dark ? '切换到浅色模式' : '切换到深色模式'
  const location = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen, mobile] = useMobilePanel(768)
  const menuButton = useRef(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const lastFocus = useRef(null)
  const searchButton = useRef(null)

  const openSearch = useCallback(() => {
    lastFocus.current = mobileMenuOpen ? menuButton.current : document.activeElement
    setMobileMenuOpen(false)
    setSearchOpen(true)
  }, [mobileMenuOpen, setMobileMenuOpen])

  useEffect(() => {
    function shortcut(event) {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false)
        menuButton.current?.focus({ preventScroll: true })
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!searchOpen && !document.querySelector('dialog[open]')) openSearch()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [searchOpen, mobileMenuOpen, setMobileMenuOpen, openSearch])

  const toggleMobileMenu = () => {
    setMobileMenuOpen((prev) => !prev)
  }

  // '/' 用精确匹配，其余按前缀匹配，使 /articles/:id 也能高亮「文章」
  const isActive = (path) =>
    path === '/'
      ? location.pathname === '/'
      : (path === '/articles' && (location.pathname === '/search' || location.pathname.startsWith('/posts/')))
        || location.pathname === path || location.pathname.startsWith(`${path}/`)
  const activePath = navLinks.find(link => isActive(link.path))?.path
  const underline = useNavUnderline(activePath)

  return (
    <header className='header'>
      <div className='container header-container'>
        <Link to='/' className='header-logo'>
          SiaBao
        </Link>

        <nav id="site-nav" className={`header-nav ${mobileMenuOpen ? 'header-nav-open' : ''}`}
          inert={mobile && !mobileMenuOpen}>
          {navLinks.map((link) => (
            <Link
              key={link.path}
              to={link.path}
              className={`header-nav-link ${activePath === link.path ? 'active' : ''}`}
              aria-current={activePath === link.path ? 'page' : undefined}
              onClick={() => setMobileMenuOpen(false)}
            >
              {link.label}
              {activePath === link.path && <span ref={underline} className="header-nav-underline" aria-hidden="true" />}
            </Link>
          ))}
        </nav>

        <div className="header-tools">
          <button type="button" ref={searchButton} className="header-icon-button"
            aria-label="全站搜索" title="全站搜索 (Ctrl / ⌘ + K)" aria-haspopup="dialog"
            aria-keyshortcuts="Control+k Meta+k" onClick={openSearch}>
            <Search size={18} strokeWidth={2.5} aria-hidden="true" />
          </button>
          <button type="button" className="header-icon-button" aria-label={themeAction} title={themeAction}
            onClick={() => setPreference(dark ? 'light' : 'dark')}>
            {dark
              ? <Moon size={18} fill="currentColor" aria-hidden="true" />
              : <Sun size={18} fill="currentColor" strokeWidth={2.5} aria-hidden="true" />}
          </button>
          <button
            className='header-mobile-toggle'
            ref={menuButton}
            onClick={toggleMobileMenu}
            aria-controls='site-nav'
            aria-expanded={mobileMenuOpen}
            aria-label='切换菜单'
          >
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>
      {searchOpen && <QuickSearch onClose={() => {
        setSearchOpen(false)
        const target = lastFocus.current
        const focus = target && target !== document.body ? target : searchButton.current
        focus?.focus({ preventScroll: true })
      }} />}
    </header>
  )
}
