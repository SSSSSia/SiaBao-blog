import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import './Select.css'

// 站内统一单选列表，保留选项的原始值类型。
export default function Select({ value, options, onChange, placeholder = '', ariaLabel, className = '' }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const root = useRef(null)
  const list = useRef(null)
  const id = useId()
  const selected = options.find(option => option.value === value)

  useLayoutEffect(() => {
    if (!open) return
    const item = list.current.querySelector('[aria-selected=true]') || list.current.querySelector('button')
    item?.focus({ preventScroll: true })
    item?.scrollIntoView?.({ block: 'nearest' })
  }, [open])

  useEffect(() => {
    if (!open) return
    const outside = event => {
      if (!root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    setOpen(false)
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
      setOpen(true)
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
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}>
      <button type="button" className="admin-select-trigger" ref={trigger}
        onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-label={ariaLabel} disabled={!options.length}>
        <span>{selected ? selected.label : placeholder}</span>
        <span className={'admin-select-caret' + (open ? ' admin-select-caret-open' : '')} />
      </button>
      {open && (
        <ul id={id} ref={list} className="admin-select-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option, idx) => (
            <li key={(option.value ?? 'all') + '-' + idx} role="presentation">
              <button type="button" role="option" tabIndex={-1}
                aria-selected={value === option.value}
                className={'admin-select-option' + (value === option.value ? ' admin-select-option-active' : '')}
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
