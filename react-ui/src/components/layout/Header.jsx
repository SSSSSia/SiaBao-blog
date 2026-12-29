import { Link, useLocation } from 'react-router-dom'
import { Menu, Monitor, Moon, Search, Sun, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../../hooks/useTheme'
import Select from '../ui/Select'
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

const themes = [['system', '跟随系统', Monitor], ['light', '浅色', Sun], ['dark', '深色', Moon]]
  .map(option => {
    const [value, name, Icon] = option
    return {
      value,
      label: <span className="theme-label"><Icon size={16} aria-hidden="true" /><span>{name}</span></span>,
    }
  })

export default function Header() {
  const { preference, setPreference } = useTheme()
  const location = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const lastFocus = useRef(null)
  const searchButton = useRef(null)

  function openSearch() {
    lastFocus.current = document.activeElement
    setMobileMenuOpen(false)
    setSearchOpen(true)
  }

  useEffect(() => {
    function shortcut(event) {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape') setMobileMenuOpen(false)
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!searchOpen && !document.querySelector('dialog[open]')) openSearch()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [searchOpen])

  const toggleMobileMenu = () => {
    setMobileMenuOpen((prev) => !prev)
  }

  // '/' 用精确匹配，其余按前缀匹配，使 /articles/:id 也能高亮「文章」
  const isActive = (path) =>
    path === '/'
      ? location.pathname === '/'
      : (path === '/articles' && location.pathname === '/search') || location.pathname === path || location.pathname.startsWith(`${path}/`)

  return (
    <header className='header'>
      <div className='container header-container'>
        <Link to='/' className='header-logo'>
          SiaBao
        </Link>

        <nav className={`header-nav ${mobileMenuOpen ? 'header-nav-open' : ''}`}>
          {navLinks.map((link) => (
            <Link
              key={link.path}
              to={link.path}
              className={`header-nav-link ${isActive(link.path) ? 'active' : ''}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="header-tools">
          <button type="button" ref={searchButton} className="header-search-button"
            aria-label="全站搜索" title="全站搜索 (Ctrl / ⌘ + K)" aria-haspopup="dialog"
            aria-keyshortcuts="Control+k Meta+k" onClick={openSearch}>
            <Search size={17} />
            <span>搜索</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <Select className="header-theme" ariaLabel="阅读主题" value={preference}
            options={themes} onChange={setPreference} />
          <button
            className='header-mobile-toggle'
            onClick={toggleMobileMenu}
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
