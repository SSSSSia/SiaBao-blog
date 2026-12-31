import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, ImagePlus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { mediaApi, uploadImage } from '../../api/upload'
import SelectionIndicator from '../../components/ui/SelectionIndicator'
import { useModalDialog } from '../../hooks/useModalDialog'
import { confirm } from '../../utils/confirmDialog'
import { adminToast } from '../../utils/adminToast'
import './MediaManage.css'

const source = { article: '文章', history: '历史版本', revision: '修订稿', series: '专栏封面', site: '站点配置' }
const formatSize = size => size < 1024 * 1024 ? Math.max(1, Math.round(size / 1024)) + ' KB' : (size / 1024 / 1024).toFixed(1) + ' MB'
const empty = { items: [], trash: [], grace_days: 30 }
const date = value => new Date(value).toLocaleDateString('zh-CN')

function ImagePreview({ item, onClose }) {
  const { dialogProps, dismiss } = useModalDialog(onClose)
  return (
    <dialog {...dialogProps} className="preview-dialog media-preview" aria-label="图片预览">
      <button className="media-icon" type="button" aria-label="关闭预览" onClick={dismiss}><X size={20} /></button>
      <img src={item.url} alt={item.filename} />
      <p>{item.filename} · {formatSize(item.size)}</p>
    </dialog>
  )
}

export default function MediaManage({ onPick, onClose }) {
  const [data, setData] = useState(empty)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('all')
  const [limit, setLimit] = useState(24)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const picker = useRef(null)
  const request = useRef(0)
  const reload = useCallback(async () => {
    const seq = ++request.current
    setBusy(true)
    setError('')
    try {
      const next = await mediaApi.list()
      if (seq === request.current) setData(next)
    } catch (e) {
      if (seq === request.current) setError(e.message || '图片读取失败')
    } finally {
      if (seq === request.current) setBusy(false)
    }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const tabs = useMemo(() => {
    const used = data.items.filter(row => row.references.length)
    return [
      ['all', '全部', data.items], ['used', '已引用', used],
      ['free', '未引用', data.items.filter(row => !row.references.length)],
      ...(onPick ? [] : [['trash', '回收站', data.trash]]),
    ]
  }, [data, onPick])
  const trash = tab === 'trash'
  const text = query.trim().toLowerCase()
  const items = tabs.find(([key]) => key === tab)[2].filter(row =>
    [row.path, ...row.references.map(ref => ref.title)].some(value => value.toLowerCase().includes(text)))

  const act = async (write, notice) => {
    setBusy(true)
    setError('')
    try {
      await write()
      adminToast.saveSuccess(notice)
      await reload()
    } catch (e) {
      setError(e.message || '操作未完成，请刷新重试')
      setBusy(false)
    }
  }
  const recycle = row => confirm('移入回收站后，原链接会暂时失效。请先确认没有尚未提交的草稿在使用这张图片。', () =>
    act(() => mediaApi.recycle(row.path), '已移入回收站'), { confirmText: '确认移入' })
  const purge = row => confirm('将永久删除「' + row.filename + '」，此操作无法撤销。', () =>
    act(() => mediaApi.purge(row.id), '已永久删除'), { confirmText: '确认永久删除' })
  const copy = async row => {
    try {
      await navigator.clipboard.writeText('![图片](' + row.url + ')')
      adminToast.saveSuccess('已复制 Markdown')
    } catch { setError('无法访问剪贴板，请点击预览后复制图片地址') }
  }
  return (
    <section className="media-page">
      <div className="media-top">
        {onPick ? <h2>选择已有图片</h2> : <h1>资源管理</h1>}
        <button type="button" className="media-icon" disabled={busy} aria-label="刷新资源" onClick={reload}><RefreshCw size={17} /></button>
        {onPick ? <button type="button" className="media-icon" onClick={onClose} aria-label="关闭资源库"><X size={20} /></button> :
          <button type="button" className="media-upload" disabled={busy} onClick={() => picker.current.click()}>
            <ImagePlus size={17} />上传图片
          </button>}
        <input type="file" hidden ref={picker} accept="image/*" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            setQuery(''); setTab('all'); setLimit(24)
            void act(() => uploadImage(file), '图片已加入资源库')
          }
        }} />
      </div>
      <div className="media-filters">
        <div className="media-tabs">
          <SelectionIndicator active={tab} />
          {tabs.map(([key, label, rows]) =>
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setLimit(24) }}>
              {label} {rows.length}
            </button>
          )}
        </div>
        <label className="media-search"><Search size={16} />
          <input type="search" aria-label="搜索资源" placeholder="文件名、路径或引用标题" value={query}
            onChange={e => { setQuery(e.target.value); setLimit(24) }} />
        </label>
      </div>
      {trash && <p>回收站位于私有目录。保留满 {data.grace_days} 天后可手动永久删除，恢复不会覆盖原路径的新文件。</p>}
      {!onPick && tab === 'free' && <p>只统计服务器已有内容。浏览器本机草稿和外部网站的引用无法核对。</p>}
      {error && <p className="media-error" role="alert">{error}</p>}
      {busy && <p role="status">正在核对资源…</p>}
      {!items.length && !busy && !error && <p className="media-empty">{text ? '没有匹配的图片' : '此处暂无图片'}</p>}
      <div className="media-grid">
        {items.slice(0, limit).map(row => <article className="media-card" key={row.id || row.path}>
          {!trash && <button type="button" className="media-thumb" aria-label={'预览 ' + row.filename} onClick={() => setPreview(row)}>
            <img src={row.url} alt="" loading="lazy" />
          </button>}
          <div className="media-body">
            <h3 title={row.path}>{row.filename}</h3>
            <small>{formatSize(row.size)} · {trash ? '移入于 ' + date(row.removed_at) : row.temporary ? '临时上传' : row.references.length + ' 处引用'}</small>
            {!!row.references.length && <details className="smooth-details">
              <summary>查看引用</summary>
              {row.references.map((ref, i) => <p key={i}>{ref.kind === 'site' ? '站点配置' : source[ref.kind] + ' · ' + ref.title}</p>)}
            </details>}
            {trash && !row.can_purge && <p>{date(row.eligible_at)} 起可手动删除</p>}
          </div>
          <div className="media-actions">
            {trash ? <>
              <button type="button" disabled={busy} onClick={() => act(() => mediaApi.restore(row.id), '已恢复原图')}>恢复原图</button>
              <button type="button" disabled={busy || !row.can_purge || !!row.references.length} onClick={() => purge(row)}>永久删除</button>
            </> : onPick ?
              <button type="button" disabled={row.temporary || busy} onClick={() => onPick(row)}>{row.temporary ? '请先保存原文章' : '插入图片'}</button> :
              <>
                <button type="button" disabled={row.temporary} onClick={() => copy(row)}><Copy size={14} />复制 Markdown</button>
                <button type="button" disabled={busy || !!row.references.length} onClick={() => recycle(row)}
                  aria-label="移入回收站" title={row.references.length ? '图片仍有引用' : '移入回收站'}><Trash2 size={15} /></button>
              </>}
          </div>
        </article>)}
      </div>
      {items.length > limit && <button type="button" className="media-more" onClick={() => setLimit(limit + 24)}>查看更多</button>}
      {preview && <ImagePreview item={preview} onClose={() => setPreview(null)} />}
    </section>
  )
}
