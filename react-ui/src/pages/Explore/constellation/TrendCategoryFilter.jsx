import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Funnel } from 'lucide-react'

export default function TrendCategoryFilter({ nodes, hiddenCategories, toggleCategory, showAllCategories, getCategoryColor }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  const panel = useRef(null)
  const panelId = useId()
  const categories = useMemo(() => {
    const counts = new Map()
    for (const { category } of nodes) counts.set(category, (counts.get(category) || 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [nodes])
  const count = hiddenCategories.size
  const label = count ? `分类筛选，已隐藏 ${count} 类` : '分类筛选'

  // 横屏或工具栏靠近视口底部时向上展开，避开吸顶导航。
  useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current
    const menu = panel.current
    const header = document.querySelector('.header')
    const place = () => {
      const rect = button.getBoundingClientRect()
      const above = rect.top - (header?.getBoundingClientRect().bottom ?? 0)
      const below = window.innerHeight - rect.bottom
      const up = below < 200 && above > below
      menu.style.setProperty('--filter-space', `${up ? above : below}px`)
      menu.style.top = up ? 'auto' : ''
      menu.style.bottom = up ? `calc(100% - ${button.offsetTop}px + var(--space-1))` : ''
    }
    place()
    const observer = new ResizeObserver(place)
    if (button.offsetParent) observer.observe(button.offsetParent)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const closeOutside = event => {
      if (!root.current?.contains(event.target)) setOpen(false)
    }
    const escape = event => {
      if (event.key !== 'Escape') return
      // 先关闭筛选，保留画布的全屏、聚焦和选中状态。
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className="trend-filter" ref={root}>
      <button type="button" ref={trigger} className="constellation-refresh trend-filter-toggle"
        aria-label={label} title={label} aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(value => !value)}>
        <Funnel size={15} aria-hidden="true" />
        {count > 0 && <span className="trend-filter-count" aria-hidden="true">{count}</span>}
      </button>
      <div className="trend-filter-panel" ref={panel} role="group" aria-label="显示的分类" id={panelId}
        hidden={!open} inert={!open} aria-hidden={!open}>
        <div className="trend-filter-heading">
          <strong>分类筛选</strong>
          <button type="button" disabled={!count} onClick={showAllCategories}>显示全部</button>
        </div>
        <div className="trend-filter-list">
          {categories.map(([name, total]) => (
            <button key={name} type="button" className="trend-filter-item" aria-label={`${name}，${total} 个节点`}
              aria-pressed={!hiddenCategories.has(name)} onClick={() => toggleCategory(name)}>
              <span className="trend-filter-dot" style={{ backgroundColor: getCategoryColor(name) }} />
              <span className="trend-filter-name">{name}</span>
              <span className="trend-filter-total">{total}</span>
              <Check size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
