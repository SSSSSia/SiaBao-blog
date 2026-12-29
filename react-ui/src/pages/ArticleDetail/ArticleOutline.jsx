import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Check, ChevronDown, ChevronUp, Link2, List, X } from 'lucide-react'
import { copyText } from './articleContent'

export default function ArticleOutline({ headings, current, progress, publicPath }) {
  const { pathname, search } = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const sidebar = useRef(null)
  const toggle = useRef(null)
  const closeButton = useRef(null)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])

  useEffect(() => {
    // 只移动目录自身，避免 scrollIntoView 连带滚动整页。
    const panel = sidebar.current
    const link = panel.querySelector('[aria-current="location"]')
    if (!link) return
    const item = link.getBoundingClientRect()
    const bounds = panel.getBoundingClientRect()
    if (item.top < bounds.top + 54 || item.bottom > bounds.bottom) {
      panel.scrollTop += item.top - bounds.top - panel.clientHeight / 2
    }
  }, [current, collapsed, mobileOpen])

  useEffect(() => {
    if (!mobileOpen) return
    closeButton.current?.focus({ preventScroll: true })
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false)
        toggle.current?.focus({ preventScroll: true })
      }
      if (e.key === 'Tab') {
        const links = sidebar.current.querySelectorAll('button, a')
        const last = links[links.length - 1]
        if (e.shiftKey && e.target === links[0]) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && e.target === last) {
          e.preventDefault()
          links[0].focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen])

  const copy = async (id) => {
    const url = new URL(publicPath || pathname, window.location.origin)
    url.hash = encodeURIComponent(id)
    const ok = await copyText(url.href)
    setFeedback({ id, ok })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setFeedback(null), 1800)
  }

  return (
    <>
      <button
        ref={toggle} className='mobile-toc-toggle'
        onClick={() => { setMobileOpen(true); setCollapsed(false) }}
        aria-label='切换目录' aria-expanded={mobileOpen} aria-controls='article-outline'
      >
        <List size={18} />目录
      </button>
      <div
        className={`mobile-toc-overlay ${mobileOpen ? 'mobile-toc-overlay-open' : ''}`}
        onClick={() => setMobileOpen(false)} aria-hidden='true'
      />
      <aside
        id='article-outline' aria-label='文章目录' ref={sidebar}
        className={`article-toc-wrapper ${mobileOpen ? 'article-toc-wrapper-mobile-open' : ''}`}
      >
        <div className='article-toc'>
          <div className='reading-toc-header'>
            <h3 className='toc-title'>目录</h3>
            <span>{progress}%</span>
            <button
              onClick={() => setCollapsed(!collapsed)}
              aria-label={collapsed ? '展开目录' : '折叠目录'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
            </button>
            <button
              ref={closeButton} className='mobile-toc-close' aria-label='关闭目录'
              onClick={() => { setMobileOpen(false); toggle.current?.focus() }}
            >
              <X size={18} />
            </button>
          </div>
          {!collapsed && (
            <ul className='toc-list'>
              {headings.map(({ id, text, level }) => (
                <li
                  key={id} className={`toc-item ${current === id ? 'toc-active' : ''}`}
                  style={{ paddingInlineStart: `${(level - 1) * 0.55}rem` }}
                >
                  <Link
                    to={{ pathname, search, hash: '#' + encodeURIComponent(id) }} replace
                    onClick={() => setMobileOpen(false)}
                    aria-current={current === id ? 'location' : undefined}
                  >
                    {text}
                  </Link>
                  <button className='reading-link' aria-label={`复制章节链接：${text}`} onClick={() => copy(id)}>
                    {feedback?.id === id && feedback.ok ? <Check size={15} /> : <Link2 size={15} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {feedback && (
            <span role='status' className='reading-copy-status'>
              {feedback.ok ? '已复制章节链接' : '复制失败，请长按或右击章节链接复制'}
            </span>
          )}
        </div>
      </aside>
    </>
  )
}
