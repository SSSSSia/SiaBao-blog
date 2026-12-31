import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import SelectionIndicator from '../../components/ui/SelectionIndicator'
import {
  Bookmark, BookOpen, Clock3, ClockCheck, Minus, Plus, Scan, SlidersHorizontal, X,
} from 'lucide-react'
import {
  clearReadingHistory, clearReadingLibrary, saveSettings, toggleReadingItem, useReadingLibrary,
} from '../../utils/readingLibrary'

export function LibraryActions({ id }) {
  const { favorites, readLater } = useReadingLibrary()
  const [temporary, setTemporary] = useState(false)
  const saved = favorites.has(String(id))
  const queued = readLater.has(String(id))
  const LaterIcon = queued ? ClockCheck : Clock3
  const toggle = (key) => setTemporary(!toggleReadingItem(key, id))
  return (
    <>
      <button className='reading-action' aria-pressed={saved} onClick={() => toggle('favorites')}>
        <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />
        {saved ? '已收藏' : '收藏'}
      </button>
      <button
        className='reading-action' aria-pressed={queued} aria-label={queued ? '已加入稍后读' : '稍后读'}
        onClick={() => toggle('readLater')}
      >
        <LaterIcon size={16} />
        <span>{queued && <span className='action-label-wide'>已加入</span>}稍后读</span>
      </button>
      {temporary && <small role='status'>浏览器未能保存，仅在此标签页生效。</small>}
    </>
  )
}

const widths = { narrow: '窄版', normal: '标准', wide: '宽版' }

function readingAnchor(body, controls, bounds) {
  const x = bounds.left + 24
  const panel = controls.querySelector('.reading-popover:not([inert])')?.getBoundingClientRect()
  const y = panel && panel.left <= x ? panel.bottom + 12 : 96
  if (y >= window.innerHeight || y >= bounds.bottom) return
  const caret = document.caretPositionFromPoint?.(x, y)
  let anchor = document.elementFromPoint(x, y)
  if (!body.contains(anchor)) return
  if (caret?.offsetNode.nodeType === Node.TEXT_NODE && body.contains(caret.offsetNode)) {
    anchor = document.createRange()
    anchor.setStart(caret.offsetNode, caret.offset)
    anchor.collapse(true)
  } else if (!caret) {
    anchor = document.caretRangeFromPoint?.(x, y) || anchor
  }
  return anchor === body ? null : anchor
}

// 连续调整时复用同一文字，即使换行也不改选下一行。读者已经滚动则重新取点。
function keepReadingLine(controls, previous) {
  previous?.stop()
  const page = controls.closest('.article-detail-page')
  const body = page.querySelector('.article-content')
  const bounds = body?.getBoundingClientRect()
  if (!bounds || bounds.top >= 0 || bounds.bottom <= 0) return

  const reuse = previous && Math.abs(previous.anchor.getBoundingClientRect().top - previous.top) < 1
  const anchor = reuse ? previous.anchor : readingAnchor(body, controls, bounds)
  if (!anchor) return
  const top = reuse ? previous.top : anchor.getBoundingClientRect().top
  const controller = new AbortController()
  const stop = () => controller.abort()
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate', 'hashchange']) {
    // 捕获阶段已经结束，触发退出专注的这次 Esc 不会取消自己的定位。
    window.addEventListener(event, stop, { signal: controller.signal, passive: true, capture: true })
  }
  function follow() {
    if (controller.signal.aborted || !body.isConnected) return stop()
    const delta = anchor.getBoundingClientRect().top - top
    if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' })
    if (page.getAnimations?.().some(a => a.transitionProperty?.startsWith('--reading-'))) {
      requestAnimationFrame(follow)
    } else stop()
  }
  requestAnimationFrame(follow)
  return { stop, anchor, top }
}

export function ReadingControls({ settings, setSettings, focused, setFocused, onClear }) {
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const controls = useRef(null)
  const trigger = useRef(null)
  const clearAction = useRef(null)
  const wasConfirming = useRef(false)
  const readingLine = useRef(null)
  const previousSize = useRef(settings.fontSize)
  useLayoutEffect(() => {
    const from = previousSize.current
    previousSize.current = settings.fontSize
    if (from === settings.fontSize) return
    const body = controls.current.closest('[data-long-article]')?.querySelector('.article-content')
    if (!body?.animate || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return

    // 大型题库每帧重排数千个节点会跳帧。用最终排版围绕阅读行缩放，限制横向溢出。
    const bounds = body.getBoundingClientRect()
    const line = readingLine.current?.anchor.getBoundingClientRect().top ?? Math.max(0, bounds.top)
    const transformOrigin = `50% ${line - bounds.top}px`
    const scale = Math.min(1.04, Math.max(.96, from / settings.fontSize))
    const motion = body.animate([
      { transformOrigin, transform: `scale(${scale})` },
      { transformOrigin, transform: 'scale(1)' },
    ], { duration: 190, easing: 'cubic-bezier(.2, .75, .25, 1)' })
    return () => motion.cancel()
  }, [settings.fontSize])
  useLayoutEffect(() => () => readingLine.current?.stop(), [])
  const preserveLine = useCallback(() => {
    readingLine.current = keepReadingLine(controls.current, readingLine.current)
  }, [])
  const toggleFocus = useCallback((value) => {
    preserveLine()
    setOpen(false)
    setConfirm(false)
    setFocused(value)
    trigger.current?.focus({ preventScroll: true })
  }, [preserveLine, setFocused])
  const change = (next) => {
    if (next.width === settings.width) return
    preserveLine()
    const updated = { ...settings, ...next }
    saveSettings(updated)
    setSettings(updated)
  }

  useEffect(() => {
    if (!open && !focused) return
    const close = () => {
      setOpen(false)
      setConfirm(false)
    }
    const outside = (e) => {
      if (!controls.current?.contains(e.target)) close()
    }
    const escape = (e) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"], dialog[open]')) return
      if (open) {
        close()
        trigger.current?.focus({ preventScroll: true })
      } else toggleFocus(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, focused, toggleFocus])

  useLayoutEffect(() => {
    let observer
    if (open && (confirm || wasConfirming.current)) {
      // 在两步操作之间保留键盘焦点，横屏时只滚动设置面板。
      const action = clearAction.current
      action.focus({ preventScroll: true })
      const panel = action.closest('.reading-popover')
      panel.scrollTop = panel.scrollHeight
      if (confirm && window.ResizeObserver) {
        observer = new ResizeObserver(() => {
          if (document.activeElement === action) panel.scrollTop = panel.scrollHeight
        })
        observer.observe(panel.querySelector('.reading-clear-warning'))
      }
    }
    wasConfirming.current = confirm
    return () => observer?.disconnect()
  }, [open, confirm])

  const clear = () => {
    preserveLine()
    clearReadingLibrary()
    clearReadingHistory()
    saveSettings(null)
    setSettings({ fontSize: 17, width: 'normal' })
    setConfirm(false)
    onClear()
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <div className='reading-controls' ref={controls}>
      <button
        ref={trigger} className='reading-action' aria-expanded={open}
        aria-controls='reading-settings' onClick={() => { setOpen(!open); setConfirm(false) }}
      >
        <SlidersHorizontal size={16} />阅读设置
      </button>
      {focused && (
        <button className='reading-action' onClick={() => toggleFocus(false)}>
          <X size={16} />退出专注
        </button>
      )}
      <section id='reading-settings' aria-label='阅读设置' className='reading-popover'
        aria-hidden={!open} inert={!open}>
        <div className='reading-setting-row'>
          字号
          <button
            aria-label='减小字号' disabled={settings.fontSize <= 14}
            onClick={() => change({ fontSize: settings.fontSize - 1 })}
          >
            <Minus size={16} />
          </button>
          <output>{settings.fontSize} px</output>
          <button
            aria-label='增大字号' disabled={settings.fontSize >= 24}
            onClick={() => change({ fontSize: settings.fontSize + 1 })}
          >
            <Plus size={16} />
          </button>
        </div>
        <div className='reading-setting-row reading-widths'>
          宽度
          <SelectionIndicator active={settings.width} />
          {Object.entries(widths).map(([key, label]) => (
            <button
              key={key} aria-pressed={settings.width === key}
              onClick={() => change({ width: key })}
            >
              {label}
            </button>
          ))}
        </div>
        {!focused && (
          <button className='reading-focus' onClick={() => toggleFocus(true)}>
            <Scan size={16} />专注阅读
          </button>
        )}
        <div className='reading-setting-links'>
          <Link to='/articles?library=favorites'>我的收藏</Link>
          <Link to='/articles?library=later'>稍后读列表</Link>
        </div>
        <div className='reading-clear-warning' inert={!confirm} aria-hidden={!confirm}>
          <div>
            <p id='reading-clear-warning'>将清除本浏览器全部收藏、稍后读、阅读进度、已读标记与字号宽度设置。</p>
          </div>
        </div>
        {confirm ? (
          <div className='reading-setting-row reading-clear-confirm'>
            <button ref={clearAction} onClick={() => setConfirm(false)}>取消</button>
            <button className='reading-clear' aria-describedby='reading-clear-warning' onClick={clear}>确认清除</button>
          </div>
        ) : (
          <button ref={clearAction} className='reading-clear' onClick={() => setConfirm(true)}>清除本机阅读数据</button>
        )}
      </section>
    </div>
  )
}

export function ReadingResume({ position, onContinue, onDismiss }) {
  if (!position) return null

  // 仅手动关闭时折叠，继续阅读时必须立即按最终正文位置计算滚动距离。
  const dismiss = (event) => {
    const banner = event.currentTarget.closest('.reading-resume')
    if (!banner.animate || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      return onDismiss()
    }
    banner.inert = true
    const motion = banner.animate([
      { height: `${banner.offsetHeight}px` },
      { height: '0px', marginBottom: 0, paddingBlock: 0, opacity: 0 },
    ], { duration: 190, easing: 'cubic-bezier(.22, .61, .36, 1)', fill: 'forwards' })
    motion.onfinish = motion.oncancel = () => { if (banner.isConnected) onDismiss() }
  }
  return (
    <div className='reading-resume'>
      <button onClick={onContinue}>
        <BookOpen size={16} />继续阅读 · 上次读到 {Math.round(position.fraction * 100)}%
      </button>
      <button aria-label='关闭续读提示' onClick={dismiss}><X size={16} /></button>
    </div>
  )
}
