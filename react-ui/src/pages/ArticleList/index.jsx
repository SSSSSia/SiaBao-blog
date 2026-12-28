import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bookmark, Clock3, FileText, List, PanelsTopLeft, SlidersHorizontal, X, CalendarDays } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Sidebar from '../../components/layout/Sidebar'
import ArticleCard from '../../components/article/ArticleCard'
import SearchField from '../../components/article/SearchField'
import Pagination from '../../components/ui/Pagination'
import Loading from '../../components/ui/Loading'
import { articleMatchPath, rememberSearch } from '../../utils/searchHistory'
import { useReadingLibrary } from '../../utils/readingLibrary'
import useArticleResults, { monthLabel } from './useArticleResults'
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

function FilterDrawer({ filters, onApply, onClose }) {
  const dialog = useRef(null)
  const [category, setCategory] = useState(filters.selectedCategory)
  const [tag, setTag] = useState(filters.selectedTag)

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
      node.close()
    }
  }, [])

  useEffect(() => {
    const resize = () => {
      if (window.innerWidth > 1024) onClose()
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [onClose])

  return (
    <dialog className="archive-drawer" ref={dialog} aria-label="筛选面板" onCancel={onClose}
      onClick={event => { if (event.target === dialog.current) onClose() }}>
      <Sidebar {...filters} onMobileClose={onClose}
        selectedCategory={category} selectedTag={tag}
        onCategoryClick={setCategory} onTagClick={setTag}
        hasActiveFilters={Boolean(category || tag)}
        hasPendingFilterChanges={category !== filters.selectedCategory || tag !== filters.selectedTag}
        onApplyFilters={() => onApply({ category, tag })}
        onClearFilters={() => onApply({ category: null, tag: null })}
      />
    </dialog>
  )
}

function Results({ articles, view, query }) {
  const card = item => (
    <ArticleCard key={item.id} article={item} query={query}
      to={query ? articleMatchPath(item) : undefined}
      onClick={query ? () => rememberSearch(query) : undefined} />
  )
  const className = 'archive-results archive-' + view + (query ? ' archive-matches' : '')
  if (view !== 'timeline') return <div className={className}>{articles.map(card)}</div>
  const groups = new Map()
  for (const article of articles) {
    const month = monthLabel(article)
    if (!groups.has(month)) groups.set(month, [])
    groups.get(month).push(article)
  }
  return (
    <div className={className}>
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
  const view = VIEWS.find(([value]) => value === params.get('view'))?.[0] || 'card'
  const library = LIBRARIES.find(([value]) => value === params.get('library'))
  const libraryIds = library && (library[0] === 'favorites' ? favorites : readLater)
  const size = Number(params.get('pageSize') ?? params.get('page_size'))
  const pageSize = PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0]

  const { articles, categories, tags, selectedCategory, selectedTag, failed, loading, retry } =
    useArticleResults({ query, category, tag, sort, view, libraryIds })
  const pages = Math.ceil(articles.length / pageSize)
  const requestedPage = Number(params.get('page'))
  const page = Number.isInteger(requestedPage) && requestedPage > 0
    ? Math.min(requestedPage, pages || 1) : 1
  const visible = articles.slice((page - 1) * pageSize, page * pageSize)
  const ready = !failed && !loading
  useListPosition(ready)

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

  const filters = {
    filterMode: true, categories, tags,
    selectedCategory: selectedCategory?.slug || category,
    selectedTag: selectedTag?.slug || tag,
    onCategoryClick: category => update({ category }),
    onTagClick: tag => update({ tag }),
  }
  const active = [
    ['q', '搜索关键词', query],
    ['category', '分类筛选', selectedCategory?.name || category],
    ['tag', '标签筛选', selectedTag?.name || tag],
    ['library', '阅读筛选', library?.[1]],
  ].filter(([, , label]) => label)
  const clearFilters = () => update({ q: null, category: null, tag: null, library: null })

  return (
    <div className="archive">
      <Header />
      <main className="container archive-grid">
        <div className="archive-main">
          <div className="archive-heading">
            <h1>{searchPage ? '文章搜索' : '全部文章'}</h1>
            {ready && <span role="status">{articles.length} 篇</span>}
            <button type="button" className="archive-filter-trigger" aria-haspopup="dialog"
              aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
              <SlidersHorizontal size={16} />筛选
            </button>
          </div>
          <SearchField query={query} onSearch={(q, options) => {
            if (q !== query) update({ q }, options)
          }} />

          <div className="archive-tools">
            <div role="group" aria-label="显示方式" className="archive-views">
              {VIEWS.map(([key, label, icon]) => (
                <button key={key} type="button" aria-pressed={key === view}
                  onClick={() => update({ view: key === 'card' ? null : key })}>
                  {icon}{label}
                </button>
              ))}
            </div>
            <div className="archive-sorts">
              <select aria-label="排序" value={sort}
                onChange={event => update({ sort: event.target.value === 'latest' ? null : event.target.value })}>
                <option value="latest">最新发布</option>
                <option value="popular">{view === 'timeline' ? '月内阅读最多' : '阅读最多'}</option>
                <option value="liked">{view === 'timeline' ? '月内点赞最多' : '点赞最多'}</option>
              </select>
              <select aria-label="每页篇数" value={pageSize} onChange={event => {
                const value = Number(event.target.value)
                update({ pageSize: value === PAGE_SIZES[0] ? null : value })
              }}>
                {PAGE_SIZES.map(n => <option key={n} value={n}>{n} 篇 / 页</option>)}
              </select>
            </div>
          </div>
          <div className="archive-library" role="group" aria-label="本机阅读记录">
            {LIBRARIES.map(([key, label, icon]) => (
              <button key={key} type="button" aria-pressed={key === library?.[0]}
                onClick={() => update({ library: key === library?.[0] ? null : key })}>
                {icon}{label}
              </button>
            ))}
          </div>
          {active.length > 0 && (
            <div className="archive-filters">
              {active.map(([key, name, label]) => (
                <button key={key} type="button" aria-label={'移除' + name} title={label}
                  onClick={() => update({ [key]: null })}>
                  <span>{key === 'tag' && '#'}{label}</span><X size={14} />
                </button>
              ))}
              <button type="button" className="archive-clear" onClick={clearFilters}>清除全部</button>
            </div>
          )}

          {failed ? (
            <div className="archive-message" role="alert">
              <p>文章加载失败，请检查网络后重试。</p>
              <button type="button" className="btn" onClick={retry}>重试</button>
            </div>
          ) : loading ? (
            <div className="archive-message"><Loading text={query ? '搜索中…' : '加载文章中…'} /></div>
          ) : !articles.length ? (
            <div className="archive-message">
              <FileText size={32} />
              <h2>{active.length ? '未找到相关文章' : '暂无文章'}</h2>
              {library && <p>收藏和稍后阅读仅保存在当前浏览器。</p>}
              {active.length > 0 && <button type="button" className="btn" onClick={clearFilters}>查看全部文章</button>}
            </div>
          ) : (
            <>
              <Results articles={visible} view={view} query={query} />
              <Pagination currentPage={page} totalPages={pages} maxVisiblePages={5} onPageChange={next => {
                update({ page: next === 1 ? null : next })
                window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
              }} />
            </>
          )}
        </div>

        <div className="archive-sidebar"><Sidebar {...filters} /></div>
        {drawerOpen && <FilterDrawer filters={filters} onClose={() => setDrawerOpen(false)}
          onApply={draft => { update(draft); setDrawerOpen(false) }} />}
      </main>
      <Footer />
    </div>
  )
}
