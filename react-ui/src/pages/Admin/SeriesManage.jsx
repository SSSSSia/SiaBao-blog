import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Plus, Search, X } from 'lucide-react'
import { seriesApi } from '../../api/series'
import { uploadImage } from '../../api/upload'
import { confirm } from '../../utils/confirmDialog'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import SelectionIndicator from '../../components/ui/SelectionIndicator'
import './SeriesManage.css'

const empty = { slug: '', title: '', description: '', cover: '', article_ids: [], published: false }

function ordered(items, index, entry, position) {
  const result = items.filter((_, i) => i !== index)
  if (entry) result.splice(position, 0, entry)
  return result
}

function OrderButtons({ name, position, size, onMove }) {
  return (
    <div className="sm-order">
      <button type="button" aria-label={'上移' + name} disabled={!position}
        onClick={() => onMove(position - 1)}><ArrowUp size={16} /></button>
      <button type="button" aria-label={'下移' + name} disabled={position >= size - 1}
        onClick={() => onMove(position + 1)}><ArrowDown size={16} /></button>
    </div>
  )
}

function ArticlePicker({ articles, ids, setIds }) {
  const [query, setQuery] = useState('')
  const byId = new Map(articles.map(item => [item.id, item]))
  const selected = new Set(ids)
  const candidates = articles.filter(item => !selected.has(item.id) &&
    (item.title + ' ' + item.category).toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="sm-picker">
      <section>
        <h3>阅读顺序 <small>{ids.length} 篇</small></h3>
        {ids.length === 0 && <p>从已发布文章中添加专栏内容。</p>}
        <ol>
          {ids.map((id, i) => {
            const title = byId.get(id)?.title ?? '文章已不可用'
            return (
              <li key={id}>
                <small>{i + 1}</small>
                <span>{title}</span>
                <OrderButtons name={' ' + title} position={i} size={ids.length}
                  onMove={to => setIds(ordered(ids, i, id, to))} />
                <button type="button" aria-label={'移除 ' + title}
                  onClick={() => setIds(ids.filter(value => value !== id))}><X size={16} /></button>
              </li>
            )
          })}
        </ol>
      </section>
      <section>
        <h3>添加文章</h3>
        <label className="sm-search">
          <Search size={16} />
          <input type="search" aria-label="查找已发布文章" placeholder="按标题或分类查找"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="sm-options">
          {candidates.map(item => (
            <button type="button" key={item.id} aria-label={'添加 ' + item.title}
              onClick={() => setIds([...ids, item.id])} disabled={ids.length >= 1000}>
              <span>{item.title}</span><Plus size={16} />
            </button>
          ))}
          {!candidates.length && <p>{query ? '没有匹配的文章' : '没有更多已发布文章'}</p>}
        </div>
      </section>
    </div>
  )
}

function Workspace({ data, reload }) {
  const toolbar = useRef(null)
  const [config, setConfig] = useState(data)
  const { series, version } = config
  const [index, setIndex] = useState(0)
  const [position, setPosition] = useState(0)
  const [item, setItem] = useState(series[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const original = series[index]
  const dirty = !!item && (position !== index || JSON.stringify(original || empty) !== JSON.stringify(item))
  const { confirmLeave } = useUnsavedChangesGuard({
    scope: 'series', currentPath: '/admin/series', isDirty: dirty || busy,
  })

  function select(i, next) {
    setIndex(i)
    setPosition(i)
    setItem(next)
    setError('')
    setStatus('')
  }

  function switchTo(i, next) {
    const change = () => select(i, next)
    if (dirty) confirmLeave(change, { message: '要放弃当前专栏未保存的改动吗？', confirmText: '放弃修改' })
    else change()
  }

  function patch(fields) {
    setItem(current => ({ ...current, ...fields }))
    setError('')
    setStatus('')
  }

  async function upload(file) {
    if (!file) return
    setBusy(true)
    try {
      const { path } = await uploadImage(file)
      if (!path?.startsWith('/public/')) throw new Error()
      patch({ cover: path })
    } catch {
      setError('封面上传失败，请核对图片大小与格式后重试。')
    } finally {
      setBusy(false)
    }
  }

  async function persist(next, message) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const saved = await seriesApi.saveAdmin({ version, series: ordered(series, index, next, position) })
      setConfig(saved)
      const active = next ? position : Math.max(0, Math.min(index, saved.series.length - 1))
      select(active, saved.series[active])
      setStatus(message)
    } catch (err) {
      setError(err.status === 409
        ? '其他页面已更新专栏，当前输入已保留。请先复制改动，再重新加载。'
        : err.status === 422 ? '保存失败，请检查封面地址和所选文章是否仍然公开。' : '保存失败，请检查网络后重试。')
    } finally {
      setBusy(false)
    }
  }

  function save(published) {
    const next = { ...item, published, slug: item.slug.trim(), title: item.title.trim(), cover: item.cover.trim() }
    if (!next.title) return setError('请填写专栏名称')
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(next.slug)) return setError('链接标识只支持小写字母、数字和分隔用的短横线')
    if (series.some((row, i) => i !== index && row.slug === next.slug)) return setError('链接标识已被占用')
    if (published && !next.article_ids.length) return setError('请先添加文章，再发布专栏')
    if (next.cover && !/^(https:\/\/|\/public\/)\S+$/.test(next.cover)) return setError('请使用 HTTPS 或 /public/ 开头的封面地址')
    if (!published && item.published) {
      confirm('下线后读者将看不到该专栏，已收录的文章仍可访问。当前编辑将一并保存。', () => persist(next, '专栏已下线'), { confirmText: '下线' })
    } else if (published && !item.published) {
      confirm('确认向所有读者发布「' + next.title + '」及其中的 ' + next.article_ids.length + ' 篇文章？',
        () => persist(next, '专栏已发布'), { confirmText: '确认发布' })
    } else {
      persist(next, published ? '已更新公开专栏' : '草稿已保存')
    }
  }

  function focusToolbar() {
    const node = toolbar.current
    if (!node) return
    node.focus({ preventScroll: true })
    const smooth = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
    node.closest('.sm-layout').scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'instant' })
  }

  const total = series.length + (item && !original ? 1 : 0)
  const rows = ordered(series, index, item, position)
  return (
    <fieldset className="series-manage" disabled={busy}>
      <div className="sm-head">
        <h1>专栏管理</h1>
        <button type="button" className="sm-primary" disabled={series.length >= 100 || (item && !original)}
          onClick={() => switchTo(series.length, empty)}><Plus size={17} />新建专栏</button>
      </div>
      {version === 'initial' && <p className="sm-info">已按公开文章试排建议草稿。保存时会保留整份列表，只有主动发布的专栏会出现在前台。</p>}
      <div className="sm-layout">
        <nav aria-label="专栏列表">
          {rows.length > 0 && <SelectionIndicator active={position} />}
          {rows.map((row, i) => (
            <button type="button" key={i} aria-current={i === position ? 'true' : undefined}
              onClick={() => { if (i !== position) switchTo(series.indexOf(row), row) }}>
              <span>{row.title || '新专栏'}</span>
              <small>{row.published ? '已发布' : '草稿'} · {row.article_ids.length} 篇</small>
            </button>
          ))}
        </nav>
        {item ? <div className="sm-editor">
          <div className="sm-toolbar" ref={toolbar} tabIndex={-1}>
            <div className="sm-context">
              <strong>{item.published ? '已发布' : '草稿'}</strong>
              {dirty && <small>未保存</small>}
              {status && <small role="status">{status}</small>}
              {original?.published && <a href={'/series/' + original.slug} target="_blank" rel="noopener noreferrer">
                查看专栏 <ExternalLink size={14} /></a>}
            </div>
            <div className="sm-position">
              <span>第 {position + 1} 栏</span>
              <OrderButtons name="专栏" position={position} size={total}
                onMove={to => { setPosition(to); setStatus('') }} />
            </div>
            <div className="sm-actions" role="group" aria-label="专栏操作">
              {!original && <button type="button" onClick={() => switchTo(0, series[0])}>取消</button>}
              <button type="button" onClick={() => save(false)}>{item.published ? '下线专栏' : '保存草稿'}</button>
              <button type="button" className="sm-primary" onClick={() => save(true)}>
                {item.published ? '更新专栏' : '发布专栏'}
              </button>
            </div>
            {error && <div role="alert">{error} <button type="button"
              onClick={() => confirm('重新加载将丢弃本页未保存的改动。', reload, { confirmText: '重新加载' })}>重新加载</button></div>}
          </div>
          <div className="sm-fields">
            <label>专栏名称<input maxLength={80} value={item.title}
              placeholder="例如，Rust 学习笔记" onChange={e => patch({ title: e.target.value })} /></label>
            <label>链接标识<input maxLength={64} value={item.slug} disabled={item.published}
              placeholder="rust-notes" onChange={e => patch({ slug: e.target.value })} /></label>
          </div>
          <small>访问路径 /series/{item.slug || '链接标识'} · 发布后锁定，修改需先下线。</small>
          <label>专栏简介<textarea maxLength={500} rows={3} value={item.description}
            onChange={e => patch({ description: e.target.value })} placeholder="读者会学到什么？适合从哪里开始？" /></label>
          <div className="sm-cover">
            <label>封面地址（可选）<input value={item.cover} maxLength={2048} placeholder="https:// 或 /public/"
              onChange={e => patch({ cover: e.target.value })} /></label>
            <label className="sm-upload">上传封面<input type="file" accept="image/*" onChange={event => {
              upload(event.target.files?.[0])
              event.target.value = ''
            }} /></label>
          </div>
          <ArticlePicker key={index + ':' + version} ids={item.article_ids}
            articles={data.available_articles} setIds={article_ids => patch({ article_ids })} />
          <div className="sm-bottom">
            {original && <button type="button" className="sm-delete"
              onClick={() => confirm('删除「' + original.title + '」后将移除专栏及其编排。文章和图片仍会保留。',
                () => persist(null, '已删除专栏'), { confirmText: '删除专栏' })}>删除专栏</button>}
            <button type="button" className="sm-back" onClick={focusToolbar}><ArrowUp size={15} />返回操作栏</button>
          </div>
        </div> : <p>尚未创建专栏</p>}
      </div>
    </fieldset>
  )
}

export default function SeriesManage() {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  function reload() {
    setFailed(false)
    setData(null)
    setAttempt(n => n + 1)
  }
  useEffect(() => {
    let active = true
    seriesApi.getAdmin().then(config => { if (active) setData(config) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [attempt])
  if (failed) return <div role="alert">无法加载专栏。<button className="btn" onClick={reload}>重试</button></div>
  return data ? <Workspace data={data} reload={reload} /> : <p role="status">正在加载专栏…</p>
}
