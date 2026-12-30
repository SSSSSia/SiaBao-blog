import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import './Select.css'

// 站内统一单选列表，保留选项的原始值类型。
export default function Select({ value, options, onChange, placeholder = '', ariaLabel, className = '' }) {
  const [phase, setPhase] = useState('closed')
  const open = phase === 'open'
  const trigger = useRef(null)
  const root = useRef(null)
  const list = useRef(null)
  const highlighted = useRef(null)
  const id = useId()
  const selected = options.find(option => option.value === value)

  function highlight(item) {
    if (!list.current?.contains(item)) return
    // 列表可滚动且长标题会换行，按选项相对菜单的实际位置移动高亮。
    const { offsetTop, offsetHeight } = item
    highlighted.current = item
    list.current.style.setProperty('--option-y', offsetTop + 'px')
    list.current.style.setProperty('--option-height', offsetHeight + 'px')
  }

  useLayoutEffect(() => {
    if (!open) return
    const item = list.current.querySelector('[aria-selected=true]') || list.current.querySelector('button')
    item?.focus({ preventScroll: true })
    item?.scrollIntoView?.({ block: 'nearest' })
    const observer = window.ResizeObserver && new ResizeObserver(() => highlight(highlighted.current))
    observer?.observe(list.current)
    return () => {
      observer?.disconnect()
      highlighted.current = null
    }
  }, [open])

  function hide() {
    const animate = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
    setPhase(animate ? 'closing' : 'closed')
  }

  useEffect(() => {
    if (phase === 'closed') return
    if (phase === 'closing') {
      const timer = setTimeout(() => setPhase('closed'), 150)
      return () => clearTimeout(timer)
    }
    const outside = event => {
      if (!root.current?.contains(event.target)) hide()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [phase])

  function close() {
    hide()
    trigger.current?.focus({ preventScroll: true })
  }

  function handleKeys(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!options.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (!open) {
      setPhase('open')
      return
    }
    const items = [...list.current.querySelectorAll('[role=option]')]
    const index = items.indexOf(event.target)
    const next = {
      Home: 0, End: items.length - 1,
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index + items.length - 1) % items.length,
    }
    items[next[event.key]]?.focus()
  }

  return (
    <div ref={root} className={('admin-select ' + className).trim()} onKeyDown={handleKeys}
      onBlur={event => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) hide()
      }}>
      <button type="button" className="admin-select-trigger" ref={trigger}
        onClick={() => open ? hide() : setPhase('open')} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-label={ariaLabel} disabled={!options.length}>
        <span>{selected ? selected.label : placeholder}</span>
        <span className={'admin-select-caret' + (open ? ' admin-select-caret-open' : '')} />
      </button>
      {phase !== 'closed' && (
        <ul id={id} ref={list} className="admin-select-menu" role="listbox" aria-label={ariaLabel}
          inert={!open} aria-hidden={!open} onPointerLeave={() => highlight(document.activeElement)}>
          {options.map((option, idx) => (
            <li key={(option.value ?? 'all') + '-' + idx} role="presentation">
              <button type="button" role="option" tabIndex={-1}
                aria-selected={value === option.value}
                className={'admin-select-option' + (value === option.value ? ' admin-select-option-active' : '')}
                onFocus={event => highlight(event.currentTarget)}
                onPointerMove={event => {
                  if (event.pointerType !== 'touch' && highlighted.current !== event.currentTarget) {
                    highlight(event.currentTarget)
                  }
                }}
                onClick={() => { onChange(option.value); close() }}>
                {option.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
