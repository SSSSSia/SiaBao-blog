import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

export function ReadingControls({ settings, setSettings, focused, setFocused, onClear }) {
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const controls = useRef(null)
  const trigger = useRef(null)
  const clearAction = useRef(null)
  const wasConfirming = useRef(false)
  const change = (next) => {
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
      } else setFocused(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, focused, setFocused])

  useLayoutEffect(() => {
    if (open && (confirm || wasConfirming.current)) {
      // 在两步操作之间保留键盘焦点，横屏时只滚动设置面板。
      const action = clearAction.current
      action.focus({ preventScroll: true })
      const panel = action.closest('.reading-popover')
      panel.scrollTop = panel.scrollHeight
    }
    wasConfirming.current = confirm
  }, [open, confirm])

  const clear = () => {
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
        <button className='reading-action' onClick={() => setFocused(false)}>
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
          <button className='reading-focus' onClick={() => { setFocused(true); setOpen(false) }}>
            <Scan size={16} />专注阅读
          </button>
        )}
        <div className='reading-setting-links'>
          <Link to='/articles?library=favorites'>我的收藏</Link>
          <Link to='/articles?library=later'>稍后读列表</Link>
        </div>
        {confirm ? (
          <>
            <p id='reading-clear-warning'>将清除本浏览器全部收藏、稍后读、阅读进度、已读标记与字号宽度设置。</p>
            <div className='reading-setting-row reading-clear-confirm'>
              <button ref={clearAction} onClick={() => setConfirm(false)}>取消</button>
              <button className='reading-clear' aria-describedby='reading-clear-warning' onClick={clear}>确认清除</button>
            </div>
          </>
        ) : (
          <button ref={clearAction} className='reading-clear' onClick={() => setConfirm(true)}>清除本机阅读数据</button>
        )}
      </section>
    </div>
  )
}

export function ReadingResume({ position, onContinue, onDismiss }) {
  if (!position) return null
  return (
    <div className='reading-resume'>
      <button onClick={onContinue}>
        <BookOpen size={16} />继续阅读 · 上次读到 {Math.round(position.fraction * 100)}%
      </button>
      <button aria-label='关闭续读提示' onClick={onDismiss}><X size={16} /></button>
    </div>
  )
}
