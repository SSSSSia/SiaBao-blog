import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Clock3, FileText, Search, X } from 'lucide-react'
import { articleApi } from '../../api/articles'
import { clearSearches, recentSearches, rememberSearch } from '../../utils/searchHistory'
import SearchHighlight from './SearchHighlight'
import './SearchField.css'

// 列表只同步关键词到 URL，快速搜索才在此直接请求前五条。
export default function SearchField({ query = '', onSearch, onOpenArticle, onClose }) {
  const quick = !!onOpenArticle
  const [value, setValue] = useState(query)
  const [previous, setPrevious] = useState(query)
  const [open, setOpen] = useState(quick)
  const [history, setHistory] = useState(recentSearches)
  const [leaving, setLeaving] = useState(null)
  const [active, setActive] = useState(-1)
  const [response, setResponse] = useState(null)
  const composing = useRef(false)
  const input = useRef(null)
  const timer = useRef(null)
  const generation = useRef(0)
  const listId = useId()
  const term = value.trim()

  if (query !== previous) {
    setPrevious(query)
    if (query !== term) setValue(query)
    setActive(-1)
  }

  useEffect(() => {
    const pending = generation
    return () => {
      clearTimeout(timer.current)
      pending.current++
    }
  }, [query])

  const results = response?.articles ?? []
  const options = open ? (term ? results : history) : []
  const displayed = leaving || options
  const selected = options[active]
  const selectedId = selected ? listId + '-' + active : undefined

  // 候选项可换行，按实际行高和位置移动同一块高亮，避免悬停和键盘产生两个选中项。
  useLayoutEffect(() => {
    const item = selectedId && document.getElementById(selectedId)
    if (!item) return
    const list = item.parentElement
    const measure = () => {
      list.style.setProperty('--option-y', item.offsetTop + 'px')
      list.style.setProperty('--option-height', item.offsetHeight + 'px')
    }
    measure()
    item.scrollIntoView?.({ block: 'nearest' })
    const observer = window.ResizeObserver && new ResizeObserver(measure)
    observer?.observe(list)
    observer?.observe(item)
    return () => observer?.disconnect()
  }, [selectedId])

  // 退出时仅保留上一份列表用于淡出，键盘、焦点和搜索逻辑立即关闭。
  useEffect(() => {
    if (!leaving) return
    const timeout = setTimeout(() => setLeaving(null), 150)
    return () => clearTimeout(timeout)
  }, [leaving])

  function openPanel() {
    setLeaving(null)
    setOpen(true)
  }

  function closePanel() {
    if (!quick && open && !term && history.length &&
      window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      setLeaving(history)
    }
    setOpen(false)
    setActive(-1)
  }

  function cancelPending() {
    clearTimeout(timer.current)
    generation.current++
  }

  function edit(next) {
    cancelPending()
    setValue(next)
    setActive(-1)
    setResponse(null)
    if (!quick && next.trim()) closePanel()
    else openPanel()
    if (composing.current) return
    const q = next.trim()
    const version = generation.current
    if (quick && !q) return
    timer.current = setTimeout(async () => {
      if (!quick) {
        if (q !== query) onSearch(q, { replace: true })
        return
      }
      try {
        const page = await articleApi.search({ q, status: 'published', page: 1, pageSize: 5 })
        if (generation.current === version) setResponse(page)
      } catch {
        if (generation.current === version) setResponse({ failed: true })
      }
    }, 300)
  }

  function choose(option) {
    cancelPending()
    const next = typeof option === 'string' ? option : term
    if (!next && quick) return
    rememberSearch(next)
    setHistory(recentSearches())
    closePanel()
    setValue(next)
    if (option && typeof option !== 'string') onOpenArticle(option)
    else onSearch(next, { replace: false })
  }

  function onKeyDown(event) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (quick) onClose()
      else closePanel()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(selected)
    } else if (!open && !term && history.length && event.key === 'ArrowDown') {
      event.preventDefault()
      openPanel()
      setActive(0)
    } else if (options.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length)
    }
  }

  return (
    <div className={'reader-search' + (quick ? ' reader-search--quick' : '')}
      onBlur={event => {
        if (!quick && !event.currentTarget.contains(event.relatedTarget)) closePanel()
      }}>
      <div className="reader-search-bar">
        <Search size={19} aria-hidden="true" />
        <input ref={input} autoFocus={quick} type="text" role="combobox" aria-label="搜索文章"
          aria-expanded={options.length > 0} aria-controls={options.length ? listId : undefined}
          aria-activedescendant={selectedId} aria-autocomplete="list" autoComplete="off" enterKeyHint="search"
          placeholder="搜索标题、正文、代码或标签" value={value}
          onFocus={() => { setHistory(recentSearches()); openPanel(); setActive(-1) }}
          onClick={openPanel}
          onCompositionStart={() => { composing.current = true; cancelPending() }}
          onCompositionEnd={event => { composing.current = false; edit(event.currentTarget.value) }}
          onChange={event => edit(event.target.value)} onKeyDown={onKeyDown} />
        {value && <button type="button" aria-label="清除搜索" onClick={() => {
          edit('')
          cancelPending()
          if (!quick) onSearch('', { replace: false })
          input.current.focus()
          if (!quick) closePanel()
        }}><X size={17} /></button>}
        {quick && <button type="button" className="reader-search-close" onClick={onClose}>取消</button>}
      </div>
      {(quick || displayed.length > 0) && (
        <div className="reader-search-panel" inert={!!leaving} aria-hidden={!!leaving}>
          {(!term || leaving) && displayed.length > 0 && <div className="reader-search-label">
            最近搜索
            <button type="button" aria-label="清空最近搜索" onMouseDown={event => event.preventDefault()} onClick={() => {
              clearSearches()
              setHistory([])
              setActive(-1)
              input.current.focus()
              if (!quick) closePanel()
            }}>清空</button>
          </div>}
          {!!displayed.length && <div id={listId} role="listbox" aria-label={term && !leaving ? '匹配文章' : '最近搜索'}>
            {displayed.map((item, i) => (
              <div role="option" aria-selected={i === active} key={item.id ?? item}
                id={listId + '-' + i} className="reader-search-option"
                onMouseDown={event => event.preventDefault()}
                onPointerMove={event => {
                  if (event.pointerType !== 'touch' && i !== active) setActive(i)
                }}
                onClick={() => choose(item)}>
                {typeof item === 'string' ? <><Clock3 size={16} /><span>{item}</span></> : <>
                  <FileText size={18} />
                  <div>
                    <strong><SearchHighlight query={term} text={item.title} /></strong>
                    {item.match_excerpt && <span><SearchHighlight query={term} text={item.match_excerpt} /></span>}
                  </div>
                </>}
              </div>
            ))}
          </div>}
          {quick && <div className="reader-search-hint" role="status">
            {!term ? '输入关键词查找文章' : !response ? '正在搜索…'
              : response.failed ? '搜索失败，请稍后重试' : results.length ? '↑ ↓ 选择 · 回车打开' : '没有找到相关文章'}
            {term && <button type="button" onClick={() => choose()}>全部结果<ArrowRight size={14} /></button>}
          </div>}
        </div>
      )}
    </div>
  )
}
