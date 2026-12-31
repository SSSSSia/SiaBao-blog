import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, FolderOpen, Search, Tag, X } from 'lucide-react'
import './Sidebar.css'

const limits = { category: 8, tag: 10 }

// 旧按钮随筛选同步卸载，只在独立的非交互层里淡出文字和计数。
function fadeRemoved(layer, last, next) {
  for (const [item, pos] of last.positions) {
    if (next.positions.has(item)) continue
    const copy = document.createElement('span')
    copy.className = 'sidebar-choice'
    copy.append(...Array.from(item.firstElementChild.children, span => span.cloneNode(true)))
    Object.assign(copy.style, {
      left: pos.x + 'px', top: pos.y + 'px', width: pos.width + 'px', height: pos.height + 'px',
    })
    layer.append(copy)
  }
  if (!layer.childElementCount) return
  layer.style.top = last.top + 'px'
  const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 115, easing: 'ease-out' })
  fade.onfinish = () => layer.replaceChildren()
  return () => {
    fade.onfinish = null
    fade.cancel()
    layer.replaceChildren()
  }
}

// 联动筛选、清空和展开更多都会改变整组的自然高度。只在可见内容变化时比较布局。
function useGroupMotion(visible, canExpand, open) {
  const slot = useRef(null)
  const previous = useRef(null)
  const signature = JSON.stringify([canExpand, ...visible.map(item => [item.name, item.count])])
  useLayoutEffect(() => {
    const group = slot.current
    const last = previous.current
    // 快速反向切换时，先读出画面中间值，再取消旧动画、测量新布局。
    const start = last?.motion?.playState === 'running' ? group.getBoundingClientRect().height : last?.height
    last?.motion?.cancel()
    previous.current = null
    if (!open || !group.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    const layout = { positions: new Map() }
    const list = group.querySelector('ul')
    let clearFade
    const measure = () => {
      const { width, height } = group.getBoundingClientRect()
      layout.width = width
      layout.height = height
      if (!list) return
      layout.top = list.offsetTop
      for (const item of list.children) {
        if (item.classList.contains('sidebar-marker')) continue
        layout.positions.set(item, {
          x: item.offsetLeft, y: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight,
        })
      }
    }
    measure()
    previous.current = layout
    if (layout.width && last?.width === layout.width) {
      const timing = { duration: 230, easing: 'cubic-bezier(.2,.75,.25,1)' }
      if (Math.abs(start - layout.height) > .5) {
        layout.motion = group.animate([{ height: start + 'px' }, { height: layout.height + 'px' }], timing)
      }
      clearFade = fadeRemoved(group.querySelector('.sidebar-leaving'), last, layout)
      for (const [item, pos] of layout.positions) {
        const old = last.positions.get(item)
        if (!old) {
          item.animate([{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], timing)
        } else if (pos.x !== old.x || pos.y !== old.y) {
          item.animate([{ translate: `${old.x - pos.x}px ${old.y - pos.y}px` }, { translate: '0 0' }], timing)
        }
      }
    }
    // 换行、字体加载或手动折叠后的高度变化只更新快照，不触发新一轮过渡。
    if (!window.ResizeObserver) return clearFade
    const observer = new ResizeObserver(() => {
      if (layout.motion?.playState !== 'running') measure()
    })
    observer.observe(group)
    return () => {
      observer.disconnect()
      clearFade?.()
    }
  }, [signature, open])
  return slot
}

// 标签会换行，分类也会因另一组筛选而重新排序。每组高亮跟随选项的实际位置。
function useChoiceMotion(selected, open, expanded, items) {
  const list = useRef(null)
  useLayoutEffect(() => {
    const root = list.current
    if (!root || !open) return
    // 平移中的 li 自身会成为按钮的定位容器，直接量 li 相对列表的位置。
    const choice = root.querySelector('[aria-pressed="true"]')?.parentElement
    if (!choice) return
    const update = () => {
      root.style.setProperty('--choice-x', choice.offsetLeft + 'px')
      root.style.setProperty('--choice-y', choice.offsetTop + 'px')
      root.style.setProperty('--choice-width', choice.offsetWidth + 'px')
      root.style.setProperty('--choice-height', choice.offsetHeight + 'px')
    }
    update()
    if (!window.ResizeObserver) return
    const observer = new ResizeObserver(update)
    observer.observe(root)
    observer.observe(choice)
    return () => observer.disconnect()
  }, [selected, open, expanded, items])
  return list
}

function FilterGroup({ kind, items, selected, onChange, searching }) {
  const [expanded, setExpanded] = useState(false)
  // 独立分类和标签页在手机上把导航放在正文前，初始收起以便直接看到文章。
  const [collapsed, setCollapsed] = useState(() =>
    !onChange && !!window.matchMedia?.('(max-width: 1024px)').matches)
  const id = useId()
  const category = kind === 'category'
  const title = category ? '分类' : '标签'
  const Icon = category ? FolderOpen : Tag
  const limit = limits[kind]
  const open = searching || !collapsed
  const list = useChoiceMotion(selected, open, expanded, items)
  const canExpand = !searching && items.length > limit
  const visible = canExpand && !expanded ? items.slice(0, limit) : [...items]

  // 保证深链接、已失效和低频的选项都能被取消，查找时只展示匹配项。
  if (selected && !searching && !visible.some(item => item.name === selected)) {
    const active = items.find(item => item.name === selected)
    if (active) visible.pop()
    visible.unshift(active || { name: selected, count: 0 })
  }
  const slot = useGroupMotion(visible, canExpand, open)

  const section = visible.length > 0 && (
    <section className="sidebar-section" aria-label={title}>
      <div className="sidebar-heading">
        <h3>
          <button type="button" className="sidebar-title" aria-expanded={open} aria-controls={id}
            disabled={searching} onClick={() => setCollapsed(!collapsed)}>
            <Icon size={17} aria-hidden="true" />{title}
            <span className="sidebar-total">{items.length}</span>
            {!searching && <ChevronDown className="sidebar-chevron" size={15} aria-hidden="true" />}
          </button>
        </h3>
        {selected && <button type="button" className="sidebar-clear" aria-label={'清除' + title}
          title={'清除' + title + '「' + selected + '」'} onClick={() => onChange({ [kind]: null })}>清除</button>}
      </div>
      <div id={id} className="sidebar-fold" inert={!open} aria-hidden={!open}>
        <div className="sidebar-options">
          <ul ref={list} className={category ? 'sidebar-list' : 'sidebar-tags'}>
            {onChange && <li aria-hidden="true" role="presentation" className="sidebar-marker" />}
            {visible.map(item => {
              const active = selected === item.name
              const label = (
                <>
                  <span className="sidebar-name">{!category && '#'}{item.name}</span>
                  <span className="sidebar-count">{item.count}</span>
                </>
              )
              return (
                <li key={item.name}>
                  {onChange ? (
                    <button type="button" className="sidebar-choice" aria-pressed={active}
                      aria-label={'筛选' + title + ' ' + item.name} aria-description={item.count + ' 篇文章'}
                      title={item.name + ' · ' + item.count + ' 篇文章'}
                      onClick={() => {
                        setCollapsed(false)
                        onChange({ [kind]: active ? null : item.name })
                      }}>
                      {label}
                    </button>
                  ) : (
                    <Link className="sidebar-choice" to={'/' + kind + '/' + encodeURIComponent(item.slug)}>{label}</Link>
                  )}
                </li>
              )
            })}
          </ul>
          {canExpand && (
            <button type="button" className="sidebar-more" aria-expanded={expanded}
              aria-label={expanded ? '收起' + title : '展开全部' + title}
              onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起' : '展开其余 ' + (items.length - limit) + ' 个'}
              <ChevronDown size={14} className="sidebar-chevron" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </section>
  )
  return (
    <div className="sidebar-slot" data-kind={kind} ref={slot}>
      <div className="sidebar-leaving" aria-hidden="true" inert />
      {section}
    </div>
  )
}

export default function Sidebar({ categories = [], tags = [], selection = {}, onChange }) {
  const [query, setQuery] = useState('')
  const input = useRef(null)
  const term = query.trim().toLowerCase()
  const searching = !!term
  const tagOnly = term.startsWith('#')
  const needle = tagOnly ? term.slice(1).trim() : term
  const matches = item => item.name.toLowerCase().includes(needle)
  const groups = tagOnly ? [] : categories.filter(matches)
  const labels = tags.filter(matches)
  // 独立页的导航数据按文章录入顺序聚合，在截取常用项前按篇数排列。
  if (!onChange) {
    groups.sort((a, b) => b.count - a.count)
    labels.sort((a, b) => b.count - a.count)
  }

  function choose(changes) {
    setQuery('')
    onChange(changes)
  }
  function clearSearch() {
    setQuery('')
    input.current?.focus()
  }

  const change = onChange && choose
  return (
    <aside className="sidebar" aria-label="分类与标签">
      {onChange && (
        <div className="sidebar-find">
          <Search size={15} aria-hidden="true" />
          <input ref={input} type="search" value={query} placeholder="查找分类或 #标签"
            aria-label="查找分类或标签" onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.stopPropagation()
                clearSearch()
              }
            }} />
          {query && <button type="button" aria-label="清空查找" onClick={clearSearch}><X size={15} /></button>}
        </div>
      )}
      <FilterGroup kind="category" items={groups} selected={selection.category} onChange={change} searching={searching} />
      <FilterGroup kind="tag" items={labels} selected={selection.tag} onChange={change} searching={searching} />
      {!groups.length && !labels.length && (searching || (!selection.category && !selection.tag)) && (
        <p className="sidebar-empty" role="status">{searching ? '没有匹配的分类或标签' : '暂无可选分类或标签'}</p>
      )}
    </aside>
  )
}
