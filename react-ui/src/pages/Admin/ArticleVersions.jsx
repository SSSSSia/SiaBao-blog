import { useMemo, useState } from 'react'
import { History, X } from 'lucide-react'
import { articleApi } from '../../api/articles'
import { confirm } from '../../utils/confirmDialog'
import RevealPanel from '../../components/ui/RevealPanel'
import './ArticleVersions.css'

const labels = { title: '标题', category: '分类', tags: '标签', excerpt: '摘要', publishedAt: '发布时间', content: '正文' }
const kinds = { draft: '草稿', published: '线上版本', revision: '修订稿' }
const date = value => new Date(value).toLocaleString('zh-CN', { hour12: false })

// 先跳过相同的开头和结尾。对大段改写直接展示两个片段，限制比较矩阵大小。
function compareLines(before, after) {
  const a = before.split('\n'), b = after.split('\n')
  let first = 0, endA = a.length, endB = b.length
  while (first < endA && first < endB && a[first] === b[first]) first++
  while (endA > first && endB > first && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const m = endA - first, n = endB - first
  if ((m + 1) * (n + 1) > 300000 || !m || !n) {
    return [['del', a.slice(first, endA).join('\n')], ['ins', b.slice(first, endB).join('\n')]]
      .filter(([, text]) => text.length)
  }
  const lengths = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      lengths[i][j] = a[first + i] === b[first + j] ? 1 + lengths[i + 1][j + 1]
        : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const rows = []
  let i = 0, j = 0
  while (i < m || j < n) {
    if (i < m && j < n && a[first + i] === b[first + j]) {
      i++; j++
    } else if (j === n || (i < m && lengths[i + 1][j] >= lengths[i][j + 1])) {
      rows.push(['del', a[first + i++]])
    } else {
      rows.push(['ins', b[first + j++]])
    }
  }
  return rows
}

function Differences({ current, candidate }) {
  const changes = useMemo(() => Object.keys(labels)
    .filter(key => current[key] !== candidate[key])
    .map(key => [key, compareLines(current[key], candidate[key])]), [current, candidate])
  if (!changes.length) return <p>内容与当前编辑区一致。</p>
  return (
    <div className="version-diff">
      <p>− 当前内容 · ＋ 恢复后内容</p>
      {changes.map(([key, rows]) => (
        <section key={key}>
          <h4>{labels[key]}</h4>
          {rows.map(([Tag, line], i) => <Tag key={i}>{Tag === 'del' ? '−' : '+'} {line || '（空行）'}</Tag>)}
        </section>
      ))}
    </div>
  )
}

export default function ArticleVersions({ id, current, version, recovery, fromArticle, restore, disabled }) {
  const [list, setList] = useState(null)
  const [choice, setChoice] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { copies, otherTab, remove } = recovery
  const load = async (selected) => {
    setBusy(true)
    setError('')
    try {
      if (!selected) {
        setList(await articleApi.getHistory(id))
        setChoice(null)
      } else {
        const row = await articleApi.getVersion(id, selected.id)
        setChoice({ form: fromArticle(row), at: row.saved_at || selected.saved_at })
      }
    } catch {
      setError('历史版本加载失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  const close = () => { setList(null); setChoice(null); setError('') }
  const apply = () => confirm('将选中版本载入编辑区。保存或发布之前，服务器内容保持不变。', () => {
    if (restore(choice)) close()
  }, { confirmText: '确认恢复', cancelText: '取消' })

  return (
    <div className="version-panel">
      <div className="version-tools">
        {id && <button type="button" disabled={disabled || busy} onClick={() => load()}>
          <History size={16} />{busy ? '加载中…' : '历史版本'}
        </button>}
        {otherTab && <span role="status">另一标签页也在修改，请先核对版本。</span>}
        {error && <span role="alert">{error}</span>}
      </div>
      {copies.map(copy => (
        <div className="recovery-row" key={copy.key}>
          <span>发现本机草稿 · {date(copy.at)} · {copy.form.title || '未命名笔记'}
            {copy.version !== version && <strong>服务器版本已变化，请比较后再恢复。</strong>}
          </span>
          <button type="button" disabled={disabled || busy} onClick={() => { setChoice(copy); setList(null) }}>查看本机草稿</button>
          <button type="button" disabled={disabled} onClick={() => confirm('确认删除这份本机草稿？服务器内容不会受影响。', () => {
            remove(copy)
            if (choice?.key === copy.key) close()
          }, { confirmText: '删除本机草稿' })}>删除</button>
        </div>
      ))}
      <RevealPanel>{(list || choice) && <section aria-label="版本比较" className="version-compare">
        <div className="version-tools">
          <h3>{choice ? '比较版本 · ' + date(choice.at) : '最近 30 个历史版本'}</h3>
          <button type="button" disabled={busy} aria-label="关闭版本比较" onClick={close}><X size={18} /></button>
        </div>
        {list && <div className="version-list">
          {!list.length && <p>暂时没有历史版本。下一次保存替换内容时会自动保留旧版。</p>}
          {list.map(row => (
            <button key={row.id} type="button" disabled={busy || disabled} onClick={() => load(row)}>
              <span>{kinds[row.kind]} · {date(row.saved_at)}</span>{row.title || '未命名笔记'}
            </button>
          ))}
        </div>}
        {choice && <>
          <Differences current={current} candidate={choice.form} />
          <button type="button" className="btn btn-primary" disabled={disabled || busy} onClick={apply}>恢复到编辑区</button>
        </>}
      </section>}</RevealPanel>
    </div>
  )
}
