import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ChartNoAxesCombined, ChevronDown, CornerDownRight, Flame, Info, RotateCw,
  Search, SearchX, ChartNoAxesColumn,
} from 'lucide-react'
import { statisticsApi } from '../../api/statistics'
import AudienceTrend from './AudienceTrend'
import './AudiencePanel.css'

const number = n => n.toLocaleString('zh-CN')

function Ranking({ data, selected, choose }) {
  const posts = data.posts.filter(p => p.views > 0).slice(0, 5)
  return <section className="dashboard-card audience-ranking" aria-label="热门文章">
    <div className="ranking-heading">
      <h3><Flame size={17} aria-hidden="true" />热门文章</h3>
      <span>阅读量</span>
    </div>
    {posts.length ? <ol>
      {posts.map((row, i) => <li key={row.id}>
        <button className="audience-post" type="button" aria-label={'查看 ' + row.title + ' 的趋势'}
          aria-pressed={selected === row.id} onClick={() => choose(selected === row.id ? '' : row.id)}>
          <span className="rank-index">{String(i + 1).padStart(2, '0')}</span>
          <span className="rank-title" title={row.title}>{row.title}</span>
          <b>{number(row.views)}</b>
          <span className="rank-track" aria-hidden="true"><span style={{ width: row.views * 100 / posts[0].views + '%' }} /></span>
        </button>
      </li>)}
    </ol> : <p className="audience-empty">这段时间还没有文章阅读记录</p>}
    {posts.length > 0 && <p className="audience-note rank-hint">
      <CornerDownRight size={13} aria-hidden="true" />选择文章查看阅读趋势
    </p>}
  </section>
}

function Insights({ data }) {
  const sections = [
    { title: '热门搜索', icon: Search, rows: data.terms },
    { title: '无结果搜索', icon: SearchX, rows: data.missing },
    { title: '文章间跳转', icon: ArrowRight, rows: data.jumps },
  ]
  return <div className="dashboard-card audience-breakdown">
    {sections.map(group =>
      <section key={group.title}>
        <h3><group.icon size={16} aria-hidden="true" />{group.title}</h3>
        {group.rows.length ? <ol>{group.rows.map((row, i) => <li key={i}>
          {row.source ? <span className="audience-pair">
            <span title={row.source}>{row.source}</span>
            <ArrowRight size={14} aria-label="到" />
            <span title={row.target}>{row.target}</span>
          </span> : <span title={row.name}>{row.name}</span>}
          <b>{number(row.count)}</b>
        </li>)}</ol> : <p className="audience-empty">暂无记录</p>}
      </section>)}
  </div>
}

function Report({ data, selection, select }) {
  const chart = useRef(null)
  if (!data.covered) return <div className="dashboard-card audience-blank">
    <ChartNoAxesColumn size={32} aria-hidden="true" />
    <p>还没有访问记录。首次访问后开始显示趋势，历史总浏览量保留在上方。</p>
  </div>
  const post = data.posts.find(p => p.id === selection)
  const totals = [
    ['页面访问', number(data.daily.reduce((n, v) => n + (v ?? 0), 0))],
    ['文章阅读', number(data.views)],
    ['读至文末', data.views ? Math.round(100 * data.finished / data.views) + '%' : '—'],
    ['站内搜索', number(data.searches)],
  ]
  const choose = id => {
    select(id)
    chart.current?.scrollIntoView?.({ block: 'nearest' })
  }
  return <>
    <div className="audience-main">
      <div ref={chart} className="dashboard-card audience-trend">
        <dl className="audience-summary">
          {totals.map(([label, value]) => <div key={label}>
            <dt>{label}</dt><dd>{value}</dd>
          </div>)}
        </dl>
        <AudienceTrend key={post?.id || 'all'} data={data} post={post} select={select} />
      </div>
      <Ranking data={data} selected={post?.id} choose={choose} />
    </div>
    <Insights data={data} />
    <div className="audience-foot">
      <span>北京时间 · 已记录 {data.covered} 天</span>
      <details>
        <summary><Info size={13} aria-hidden="true" />统计口径 <ChevronDown size={13} aria-hidden="true" /></summary>
        <p>页面访问包含文章和其他前台页面，同一读者重复访问会多次计数。读至文末按滚动到正文 99% 估算。搜索明细仅展示公开标签、分类和常用技术词，按天汇总，保留 60 天。</p>
      </details>
    </div>
  </>
}

function LoadReport({ days, selection, select, retry }) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    statisticsApi.getActivity(days).then(result => {
      if (active) setData(result)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [days])
  if (failed) return <div role="alert" className="dashboard-retry">访问统计暂时无法加载
    <button type="button" onClick={retry}>重试</button>
  </div>
  if (!data) return <p className="dashboard-card dashboard-wait" role="status">正在加载访问统计…</p>
  return <Report data={data} selection={selection} select={select} />
}

export default function AudiencePanel() {
  const [days, setDays] = useState(7)
  const [selection, select] = useState('')
  const [revision, update] = useState(0)
  const retry = () => update(n => n + 1)
  return <section className="audience" aria-label="访问与阅读">
    <div className="audience-controls">
      <h2><ChartNoAxesCombined aria-hidden="true" size={19} />访问与阅读</h2>
      <div className="audience-period" role="group" aria-label="统计周期">
        {[7, 30].map(n => <button type="button" key={n} aria-pressed={n === days} onClick={() => setDays(n)}>{n} 天</button>)}
      </div>
      <button type="button" className="audience-refresh" onClick={retry} aria-label="刷新访问统计" title="刷新访问统计">
        <RotateCw size={15} aria-hidden="true" />
      </button>
    </div>
    <LoadReport key={days + '-' + revision} days={days} selection={selection} select={select} retry={retry} />
  </section>
}
