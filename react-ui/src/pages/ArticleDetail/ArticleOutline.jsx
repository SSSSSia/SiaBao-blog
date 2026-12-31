import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Check, ChevronUp, Link2, List, X } from 'lucide-react'
import { copyText } from './articleContent'
import { useMobilePanel } from '../../hooks/useMobilePanel'

function followHeading(panel, animate) {
  const list = panel.querySelector('.toc-list')
  const row = list.querySelector('.toc-active')
  if (!row?.offsetHeight || !panel.clientHeight) {
    delete list.dataset.tracking
    return
  }

  const { offsetTop: top, offsetHeight: height } = row
  const tracking = list.hasAttribute('data-tracking')
  list.style.setProperty('--toc-y', top + 'px')
  list.style.setProperty('--toc-height', height + 'px')
  list.dataset.tracking = ''

  // 不用 scrollIntoView，避免把正文一起滚走。初次定位和布局变化直接对齐。
  const { scrollTop, clientHeight } = panel
  if (top >= scrollTop && top + height <= scrollTop + clientHeight) return
  const smooth = animate && tracking && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  panel.scrollTo({
    top: Math.max(0, top - Math.max(0, clientHeight - height) / 2),
    behavior: smooth ? 'smooth' : 'instant',
  })
  // 反向滚动时新章节可能已在视野内，先终止上次仍在进行的平滑滚动。
  if (smooth) return () => panel.scrollTo({ top: panel.scrollTop, behavior: 'instant' })
}

export default function ArticleOutline({ headings, current, progress, publicPath, focused = false }) {
  const { pathname, search } = useLocation()
  const [mobileOpen, setMobileOpen, mobile] = useMobilePanel(1024)
  const [collapsed, setCollapsed] = useState(false)
  const hidden = focused || (mobile && !mobileOpen)
  const [feedback, setFeedback] = useState(null)
  const sidebar = useRef(null)
  const scroller = useRef(null)
  const toggle = useRef(null)
  const closeButton = useRef(null)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])

  useLayoutEffect(() => {
    if (!collapsed && !hidden) return followHeading(scroller.current, true)
  }, [current, collapsed, hidden, headings])

  useLayoutEffect(() => {
    const panel = scroller.current
    const list = panel.querySelector('.toc-list')
    if (collapsed || hidden) {
      delete list.dataset.tracking
      return
    }
    const observer = window.ResizeObserver && new ResizeObserver(() => followHeading(panel, false))
    observer?.observe(panel)
    observer?.observe(list)
    return () => observer?.disconnect()
  }, [collapsed, hidden])

  useEffect(() => {
    if (!mobileOpen) return
    closeButton.current?.focus({ preventScroll: true })
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false)
        toggle.current?.focus({ preventScroll: true })
      }
      if (e.key === 'Tab') {
        const links = sidebar.current.querySelectorAll(':is(button, a):not([inert] *)')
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
  }, [mobileOpen, setMobileOpen])

  function dismiss() {
    setMobileOpen(false)
    toggle.current?.focus({ preventScroll: true })
  }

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
        onClick={dismiss} aria-hidden='true'
      />
      <aside
        id='article-outline' aria-label='文章目录' ref={sidebar} inert={hidden}
        className={`article-toc-wrapper ${mobileOpen ? 'article-toc-wrapper-mobile-open' : ''}`}
      >
        <div className='article-toc'>
          <div className='reading-toc-header'>
            <h3 className='toc-title'>目录</h3>
            <span>{progress}%</span>
            <button
              className='toc-collapse-button' aria-controls='article-outline-sections'
              onClick={() => setCollapsed(!collapsed)}
              aria-label={collapsed ? '展开目录' : '折叠目录'}
              aria-expanded={!collapsed}
            >
              <ChevronUp size={17} />
            </button>
            <button
              ref={closeButton} className='mobile-toc-close' aria-label='关闭目录'
              onClick={dismiss}
            >
              <X size={18} />
            </button>
          </div>
          <div id='article-outline-sections' className='toc-fold' aria-hidden={collapsed} inert={collapsed}>
            <div className='toc-clip'>
              <div className='toc-scroll' ref={scroller}>
                <ul className='toc-list'>
                  {headings.map(({ id, text, level }) => (
                    <li
                      key={id} className={`toc-item ${current === id ? 'toc-active' : ''}`}
                      style={{ paddingInlineStart: `${(level - 1) * 0.55}rem` }}
                    >
                      <Link
                        to={{ pathname, search, hash: '#' + encodeURIComponent(id) }} replace
                        state={{ fromOutline: true }}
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
              </div>
            </div>
          </div>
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
