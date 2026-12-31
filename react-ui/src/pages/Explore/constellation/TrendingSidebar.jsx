import { useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, ExternalLink, TrendingUp } from 'lucide-react'
import './TrendingSidebar.css'

const periods = { daily: '今日', weekly: '本周' }
const shortTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
const isMobile = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 768px)').matches
const number = n => n.toLocaleString('zh-CN')
const delta = n => (n > 0 ? '+' : '') + number(n)
const repoUrl = repo => 'https://github.com/' + repo
const validRepo = repo => typeof repo === 'string' && /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo)

// 仅旧版响应没有独立榜单字段时，才从图中还原官方身份。站内势能不参与排序。
function readBoards(nodes, trends) {
  const ids = new Map()
  const legacy = { daily: [], weekly: [] }
  for (const node of nodes) {
    if (!node.id.startsWith('gh:')) continue
    const repo = node.id.slice(3)
    ids.set(repo.toLowerCase(), node.id)
    if (!trends && node.github?.trending) {
      for (const badge of [node.github.trending].flat()) {
        if (badge?.since === 'daily' || badge?.since === 'weekly') legacy[badge.since].push({ ...badge, repo })
      }
    }
  }
  const result = {}
  for (const key of Object.keys(periods)) {
    const board = trends?.[key]
    const rows = trends ? board?.items : legacy[key]
    const items = (Array.isArray(rows) ? rows : [])
      .filter(row => validRepo(row?.repo) && Number.isInteger(row.rank) && row.rank > 0)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 15)
      .map(row => ({ ...row, id: ids.get(row.repo.toLowerCase()) }))
    result[key] = { ...board, items }
  }
  return result
}

function History({ item }) {
  const samples = (Array.isArray(item.history) ? item.history : []).filter(s =>
    Number.isFinite(s?.ts) && Number.isFinite(new Date(s.ts * 1000).getTime())
    && Number.isInteger(s.rank) && s.rank > 0 && Number.isInteger(s.stars) && s.stars >= 0)
  const first = samples[0]
  const last = samples.at(-1)
  const previous = samples.at(-2)
  if (!previous || last.ts <= previous.ts || last.ts <= first.ts) {
    return <>
      {Number.isInteger(item.stars) && item.stars >= 0 && <p>Star 总数 · {number(item.stars)}</p>}
      <p>历史样本不足，至少需要两次在榜记录。</p>
    </>
  }
  // 横轴按实际采样间隔排列，只画本榜观察到的 Star 总数，不补零、外推或平滑。
  const values = samples.map(s => s.stars)
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  const points = samples.map(s => {
    const x = 2 + 196 * (s.ts - first.ts) / (last.ts - first.ts)
    const y = range ? 38 - 36 * (s.stars - min) / range : 20
    return x + ',' + y
  }).join(' ')
  const change = previous.rank - last.rank
  const direction = change > 0 ? '上升' : '下降'
  return <>
    <p>较上次在榜（{shortTime.format(previous.ts * 1000)}）</p>
    <strong>{change ? direction + ' ' + Math.abs(change) + ' 位' : '名次持平'} · Star {delta(last.stars - previous.stars)}</strong>
    <svg viewBox="0 0 200 40" role="img"
      aria-label={'Star 总数，' + samples.length + ' 次上榜采样，从 ' + first.stars + ' 到 ' + last.stars}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
    <p>Star 总数 · {number(first.stars)} → {number(last.stars)}</p>
    <p>{shortTime.format(first.ts * 1000)} 至 {shortTime.format(last.ts * 1000)}</p>
  </>
}

function Entry({ item, locate, hidden }) {
  // 历史曲线首次展开后才绘制，随后保留节点以支持中途反向收起。
  const [opened, setOpened] = useState(null)
  const id = useId()
  const growth = Number.isFinite(item.periodStars) ? '+' + number(item.periodStars) + ' Star' : '增量未知'
  const summary = item.repo + '，第 ' + item.rank + ' 名，' + growth
  const info = <>
    <span className="constellation-trending-rank">#{item.rank}</span>
    <span className="constellation-trending-body">
      <span className="constellation-trending-label">{item.repo}</span>
      <span className="constellation-trending-delta">
        {growth}
        {!item.id && <> · 未入图 <ExternalLink size={11} aria-hidden="true" /></>}
      </span>
    </span>
  </>
  return <li hidden={hidden} inert={hidden} aria-hidden={hidden}>
    <div className="trend-row">
      {item.id
        ? <button type="button" className="constellation-trending-item" aria-label={'在图中定位 ' + summary} title={'在图中定位 ' + item.repo}
            onClick={() => locate(item.id)}>{info}</button>
        : <a className="constellation-trending-item" href={repoUrl(item.repo)} target="_blank"
            rel="noopener noreferrer" aria-label={'在 GitHub 打开 ' + summary + '，未入图'} title={'在 GitHub 打开 ' + item.repo}>{info}</a>}
      <button type="button" className="trend-history-toggle" aria-expanded={!!opened} aria-controls={opened !== null ? id : undefined}
        aria-label={item.repo + ' 的历史'} title="名次与 Star 历史" onClick={() => setOpened(!opened)}>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    </div>
    {opened !== null && <div className="trend-history-fold" id={id} hidden={!opened} inert={!opened} aria-hidden={!opened}>
      <div className="trend-history">
        <a href={repoUrl(item.repo)} target="_blank" rel="noopener noreferrer">
          {item.repo} <ExternalLink size={11} aria-hidden="true" />
        </a>
        <History item={item} />
      </div>
    </div>}
  </li>
}

function Board({ board, period, locate }) {
  const [more, setMore] = useState(false)
  const { items, fetchedAt, stale } = board
  const fetched = Date.parse(fetchedAt)
  const hasTime = Number.isFinite(fetched)
  const failed = !items.length && (!hasTime || stale)
  return <>
    <div className="trend-time" role="status">
      {hasTime ? <time dateTime={fetchedAt} title="采集时间（北京时间）">北京时间 {shortTime.format(fetched)}</time> : '采集时间未知'}
      {stale && !!items.length && <strong>已过期</strong>}
    </div>
    {!items.length ? <p className="constellation-trending-empty">
      {periods[period]}榜{failed ? '暂时无法获取' : '暂无上榜项目'}
    </p> : <ol className="constellation-trending-list">
      {items.map((item, index) => (
        <Entry key={item.repo} item={item} locate={locate} hidden={index >= 10 && !more} />
      ))}
    </ol>}
    {items.length > 10 && <button className="trend-more" type="button" aria-expanded={more} onClick={() => setMore(!more)}>
      {more ? '收起至前 10 项' : '展开其余 ' + (items.length - 10) + ' 项'}
    </button>}
    <a className="trend-source" href={'https://github.com/trending?since=' + period} target="_blank"
      rel="noopener noreferrer">GitHub Trending <ExternalLink size={11} aria-hidden="true" /></a>
  </>
}

export default function TrendingSidebar({ nodes = [], flyToNode, trends }) {
  const [collapsed, setCollapsed] = useState(isMobile)
  const [period, setPeriod] = useState('daily')
  const boards = useMemo(() => readBoards(nodes, trends), [nodes, trends])
  const toggle = useRef(null)
  const id = useId()
  if (!trends && !nodes.length) return null

  function selectTab(event) {
    const target = {
      ArrowLeft: period === 'daily' ? 'weekly' : 'daily',
      ArrowRight: period === 'daily' ? 'weekly' : 'daily',
      Home: 'daily', End: 'weekly',
    }[event.key]
    if (!target) return
    event.preventDefault()
    setPeriod(target)
    document.getElementById(id + target)?.focus()
  }

  function escape(event) {
    if (event.key !== 'Escape' || collapsed) return
    event.stopPropagation()
    setCollapsed(true)
    toggle.current.focus()
  }

  function locate(nodeId) {
    if (isMobile()) setCollapsed(true)
    flyToNode?.(nodeId)
  }

  return <aside className="constellation-trending github-trends" aria-label="GitHub 飙升榜" onKeyDown={escape}>
    <button type="button" className="constellation-trending-header" ref={toggle}
      onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed} aria-controls={id}>
      <TrendingUp size={15} aria-hidden="true" />
      <span>GitHub 飙升榜</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    <div id={id} className="trend-scroll" hidden={collapsed} inert={collapsed} aria-hidden={collapsed}>
      <div className="constellation-trending-tabs" role="tablist" aria-label="榜单周期" onKeyDown={selectTab}>
        {Object.entries(periods).map(([key, label]) => (
          <button key={key} id={id + key} type="button" role="tab" tabIndex={period === key ? 0 : -1}
            aria-selected={period === key} aria-controls={id + key + '-panel'}
            className={'constellation-trending-tab' + (period === key ? ' is-active' : '')}
            onClick={() => setPeriod(key)}>
            {label} <span className="constellation-trending-tab-count">{boards[key].items.length}</span>
          </button>
        ))}
      </div>
      {Object.keys(periods).map(key => (
        <div key={key} role="tabpanel" hidden={key !== period} id={id + key + '-panel'} aria-labelledby={id + key}>
          {key === period && <Board board={boards[key]} period={key} locate={locate} />}
        </div>
      ))}
    </div>
  </aside>
}
