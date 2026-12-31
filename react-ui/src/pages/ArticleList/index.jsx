import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bookmark, CalendarDays, Clock3, FileText, FolderOpen, List, PanelsTopLeft, Search, SlidersHorizontal, X } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Sidebar from '../../components/layout/Sidebar'
import ArticleCard from '../../components/article/ArticleCard'
import SearchField from '../../components/article/SearchField'
import Select from '../../components/ui/Select'
import Pagination from '../../components/ui/Pagination'
import SelectionIndicator from '../../components/ui/SelectionIndicator'
import Loading from '../../components/ui/Loading'
import { articleMatchPath, rememberSearch } from '../../utils/searchHistory'
import { useReadingLibrary } from '../../utils/readingLibrary'
import { useModalDialog } from '../../hooks/useModalDialog'
import useResultTransition from '../../hooks/useResultTransition'
import useArticleResults, { monthLabel } from './useArticleResults'
import { filterArticles } from './filters'
import useListPosition from './useListPosition'
import './ArticleList.css'

const PAGE_SIZES = [5, 10, 20, 50]
const VIEWS = [
  ['card', '卡片', <PanelsTopLeft size={16} />],
  ['compact', '紧凑', <List size={16} />],
  ['timeline', '时间轴', <CalendarDays size={16} />],
]
const LIBRARIES = [
  ['favorites', '我的收藏', <Bookmark size={16} />],
  ['later', '稍后阅读', <Clock3 size={16} />],
]

function FilterDrawer({ source, selection, onApply, onClose }) {
  const { dialog, dismiss, dialogProps } = useModalDialog(onClose)
  const [draft, setDraft] = useState(selection)
  const { categories, tags, articles } = useMemo(() => filterArticles(source, draft), [source, draft])
  const changed = draft.category !== selection.category || draft.tag !== selection.tag

  useEffect(() => {
    const resize = () => {
      if (window.innerWidth > 1024) onClose()
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [onClose])

  return (
    <dialog {...dialogProps} className="archive-drawer" aria-label="筛选面板"
      onClick={event => { if (event.target === dialog.current) dismiss() }}>
      <div className="archive-drawer-body">
        <div className="archive-drawer-head">
          <h2>筛选</h2>
          <button type="button" onClick={dismiss} aria-label="关闭筛选面板"><X size={20} /></button>
        </div>
        <Sidebar categories={categories} tags={tags} selection={draft}
          onChange={changes => setDraft(current => ({ ...current, ...changes }))} />
        <div className="archive-drawer-actions">
          <button type="button" disabled={!draft.category && !draft.tag}
            onClick={() => setDraft({ category: null, tag: null })}>重置</button>
          <button type="button" aria-live="polite" onClick={() => {
            if (dismiss() && changed) onApply(draft)
          }}>
            查看 {articles.length} 篇文章
          </button>
        </div>
      </div>
    </dialog>
  )
}

// 首次筛选、手机换行和清除都会改变条件栏高度，避免把下方文章瞬间推开。
function FilterSummary({ children }) {
  const slot = useRef(null)
  useLayoutEffect(() => {
    if (!window.ResizeObserver || !slot.current.animate) return
    const outer = slot.current
    const inner = outer.firstElementChild
    let height = inner.offsetHeight
    let motion
    const observer = new ResizeObserver(() => {
      const next = inner.offsetHeight
      if (next === height) return
      const from = motion?.playState === 'running' ? outer.getBoundingClientRect().height : height
      height = next
      motion?.cancel()
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      motion = outer.animate([{ height: from + 'px' }, { height: next + 'px' }],
        { duration: 210, easing: 'cubic-bezier(.22, .8, .25, 1)' })
    })
    observer.observe(inner)
    return () => {
      observer.disconnect()
      motion?.cancel()
    }
  }, [])
  return <div className="archive-filter-slot" ref={slot}><div className="archive-filters">{children}</div></div>
}

function Results({ articles, viewIndex, query, selection, onFilter, results, children }) {
  const view = VIEWS[viewIndex][0]
  if (!articles.length) return <div ref={results} className="archive-message">{children}</div>

  const card = item => (
    <ArticleCard key={item.id} article={item} query={query} selection={selection} onFilter={onFilter}
      to={query ? articleMatchPath(item) : undefined}
      onClick={query ? () => rememberSearch(query) : undefined} />
  )
  const className = 'archive-results archive-' + view + (query ? ' archive-matches' : '')
  if (view !== 'timeline') return <div ref={results} className={className}>{articles.map(card)}</div>
  const groups = new Map()
  for (const article of articles) {
    const month = monthLabel(article)
    if (!groups.has(month)) groups.set(month, [])
    groups.get(month).push(article)
  }
  return (
    <div ref={results} className={className}>
      {[...groups].map(([month, items]) => (
        <section key={month}>
          <h2 className="archive-month">{month}</h2>
          {items.map(card)}
        </section>
      ))}
    </div>
  )
}

export default function ArticleList({ searchPage = false }) {
  const [params, setParams] = useSearchParams()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const { favorites, readLater } = useReadingLibrary()
  const query = (params.get('q') ?? params.get('keyword') ?? '').trim()
  const category = params.get('category') || null
  const tag = params.get('tag') || null
  const sort = ['popular', 'liked'].includes(params.get('sort')) ? params.get('sort') : 'latest'
  const viewIndex = Math.max(0, VIEWS.findIndex(([value]) => value === params.get('view')))
  const view = VIEWS[viewIndex][0]
  const library = LIBRARIES.find(([value]) => value === params.get('library'))
  const libraryIds = library && (library[0] === 'favorites' ? favorites : readLater)
  const size = Number(params.get('pageSize') ?? params.get('page_size'))
  const pageSize = PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0]

  const { articles, categories, tags, source, selection, paramsFor, failed, loading, updating, resultQuery, retry } =
    useArticleResults({ query, category, tag, sort, view, libraryIds })
  const pages = Math.ceil(articles.length / pageSize)
  const requestedPage = Number(params.get('page'))
  const page = Number.isInteger(requestedPage) && requestedPage > 0
    ? Math.min(requestedPage, pages || 1) : 1
  const visible = articles.slice((page - 1) * pageSize, page * pageSize)
  const ready = !failed && !loading
  const results = useResultTransition(
    JSON.stringify([query, selection.category, selection.tag, library?.[0], sort, pageSize, page]), ready, viewIndex,
  )
  const resetPosition = useListPosition(ready)

  // 结果返回后再纠正旧页码；不能让加载时的空数组覆盖用户分享的第二页。
  useEffect(() => {
    if (!ready || !params.has('page') || params.get('page') === String(page)) return
    const corrected = new URLSearchParams(params)
    if (page === 1) corrected.delete('page')
    else corrected.set('page', page)
    setParams(corrected, { replace: true })
  }, [ready, params, page, setParams])

  function update(changes, { replace = false } = {}) {
    const next = new URLSearchParams(params)
    if (!('page' in changes) && !('view' in changes)) next.delete('page')
    if ('pageSize' in changes) next.delete('page_size')
    if ('q' in changes) next.delete('keyword')
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (next.toString() !== params.toString()) setParams(next, { replace })
  }

  function applyFilters(changes) {
    resetPosition()
    update(paramsFor(changes))
  }
  const filterCount = Number(!!category) + Number(!!tag)
  const active = [
    ['q', '搜索关键词', query, Search],
    ['category', '分类筛选', selection.category, FolderOpen],
    ['tag', '标签筛选', selection.tag],
    ['library', '阅读筛选', library?.[1]],
  ].filter(([, , label]) => label)
  const clearFilters = () => update({ q: null, category: null, tag: null, library: null })

  return (
    <div className="archive">
      <Header />
      <main className="container archive-grid page-reveal">
        <div className="archive-main">
          <div className="archive-heading">
            <h1>{searchPage ? '文章搜索' : '全部文章'}</h1>
            {(ready || updating) && <span role="status">{updating ? '搜索中…' : articles.length + ' 篇'}</span>}
            <button type="button" className="archive-filter-trigger" aria-haspopup="dialog"
              aria-expanded={drawerOpen} disabled={!ready} onClick={() => setDrawerOpen(true)}>
              <SlidersHorizontal size={16} />筛选
              {filterCount > 0 && <span className="archive-filter-count">{filterCount}</span>}
            </button>
          </div>
          <SearchField query={query} onSearch={(q, options) => {
            if (q !== query) update({ q }, options)
          }} />

          <div className="archive-tools">
            <div role="group" aria-label="显示方式" className="archive-views"
              style={{ '--view-index': viewIndex, '--view-count': VIEWS.length }}>
              {VIEWS.map(([key, label, icon]) => (
                <button key={key} type="button" aria-pressed={key === view}
                  onClick={() => update({ view: key === 'card' ? null : key })}>
                  {icon}{label}
                </button>
              ))}
            </div>
            <div className="archive-sorts">
              <Select ariaLabel="排序" value={sort} options={[
                { value: 'latest', label: '最新发布' },
                { value: 'popular', label: view === 'timeline' ? '月内阅读最多' : '阅读最多' },
                { value: 'liked', label: view === 'timeline' ? '月内点赞最多' : '点赞最多' },
              ]} onChange={value => update({ sort: value === 'latest' ? null : value })} />
              <Select ariaLabel="每页篇数" value={pageSize}
                options={PAGE_SIZES.map(value => ({ value, label: value + ' 篇 / 页' }))}
                onChange={value => update({ pageSize: value === PAGE_SIZES[0] ? null : value })} />
            </div>
          </div>
          <div className="archive-library" role="group" aria-label="本机阅读记录">
            <SelectionIndicator active={library?.[0]} />
            {LIBRARIES.map(([key, label, icon]) => (
              <button key={key} type="button" aria-pressed={key === library?.[0]}
                onClick={() => update({ library: key === library?.[0] ? null : key })}>
                {icon}{label}
              </button>
            ))}
          </div>
          <FilterSummary>
            {active.map(([key, name, label, Icon]) => (
              <button key={key} type="button" aria-label={'移除' + name} title={label}
                onClick={() => update({ [key]: null })}>
                {Icon && <Icon size={14} aria-hidden="true" />}
                <span>{key === 'tag' && '#'}{label}</span><X size={14} />
              </button>
            ))}
            {active.length > 0 && <button type="button" className="archive-clear" onClick={clearFilters}>清除全部</button>}
          </FilterSummary>

          {failed ? (
            <div className="archive-message" role="alert">
              <p>文章加载失败，请检查网络后重试。</p>
              <button type="button" className="btn" onClick={retry}>重试</button>
            </div>
          ) : loading && !updating ? (
            <div className="archive-message"><Loading text={query ? '搜索中…' : '加载文章中…'} /></div>
          ) : (
            <div className="archive-response" aria-busy={updating} inert={updating}>
              <Results articles={visible} viewIndex={viewIndex} query={resultQuery} selection={selection}
                results={results} onFilter={applyFilters}>
                <FileText size={32} />
                <h2>{active.length ? '未找到相关文章' : '暂无文章'}</h2>
                {library && <p>收藏和稍后阅读仅保存在当前浏览器。</p>}
                {active.length > 0 && <button type="button" className="btn" onClick={clearFilters}>查看全部文章</button>}
              </Results>
              {pages > 1 && <Pagination currentPage={page} totalPages={pages} maxVisiblePages={5} onPageChange={next => {
                resetPosition()
                update({ page: next === 1 ? null : next })
              }} />}
            </div>
          )}
        </div>

        <div className="archive-sidebar" inert={updating}>
          {(ready || updating) && <Sidebar categories={categories} tags={tags} selection={selection} onChange={applyFilters} />}
        </div>
        {drawerOpen && ready && <FilterDrawer source={source} selection={selection}
          onClose={() => setDrawerOpen(false)} onApply={applyFilters} />}
      </main>
      <Footer />
    </div>
  )
}
