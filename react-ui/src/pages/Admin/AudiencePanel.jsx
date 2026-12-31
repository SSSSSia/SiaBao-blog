import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, RotateCw } from 'lucide-react'
import Select from '../../components/ui/Select'
import SelectionIndicator from '../../components/ui/SelectionIndicator'
import { statisticsApi } from '../../api/statistics'
import './AudiencePanel.css'

const number = n => n.toLocaleString('zh-CN')
const percent = (finished, views) => views ? Math.round(100 * finished / views) + '%' : '—'
const dateLabel = date => date.slice(5).replace('-', '/')

function Trend({ data, post, children }) {
  const values = (post || data).daily
  const [focus, setFocus] = useState(values.length - 1)
  const peak = Math.max(1, ...values)
  const detail = n => values[n] === null ? '暂无记录' : number(values[n]) + ' 次'
  return (
    <div className="audience-trend">
      <div className="audience-caption">
        {children}
        <output>
          <time dateTime={data.dates[focus]}>{dateLabel(data.dates[focus])}</time> · <strong>{detail(focus)}</strong>
        </output>
      </div>
      <div className="audience-bars" role="group" aria-label="逐日趋势">
        {values.map((value, i) => <button type="button" key={data.dates[i]}
          aria-label={data.dates[i] + '，' + detail(i)}
          aria-pressed={i === focus} className={value == null ? 'unobserved' : ''}
          onPointerEnter={() => setFocus(i)} onFocus={() => setFocus(i)} onClick={() => setFocus(i)}>
          <span style={{ height: (value / peak * 100) + '%' }} />
        </button>)}
      </div>
      <div className="audience-ticks" aria-hidden="true">
        {data.dates.map((date, i) => (
          <span key={date}>{(values.length === 7 || i % 6 === 0 || i === values.length - 1) && dateLabel(date)}</span>
        ))}
      </div>
      {post && <p className="audience-note">
        <span>文章阅读 {number(post.views)} 次</span> · <span>读至文末 {percent(post.finished, post.views)}</span>
        <span>{post.change == null ? ' · 暂无完整上期数据' : ' · 较上期 ' + (post.change > 0 ? '+' : '') + post.change + ' 次'}</span>
      </p>}
    </div>
  )
}

function List({ title, unit, items, children }) {
  return <section>
    <div className="audience-list-heading">
      <h4>{title}</h4>
      {unit && <span>{unit}</span>}
    </div>
    {items.length ? <ol>{items.map((item, i) => <li key={i}>{children(item, i)}</li>)}</ol>
      : <p className="audience-note">暂无记录</p>}
  </section>
}

function Report({ data, selection, select }) {
  if (!data.covered) return <p className="audience-note">还没有访问记录。首次访问后开始显示趋势，历史总浏览量保留在上方。</p>
  const post = data.posts.find(p => p.id === selection)
  const options = [{ value: '', label: '全站访问趋势' }, ...data.posts.map(p => ({ value: p.id, label: p.title }))]
  const metrics = [
    ['页面访问', number(data.daily.reduce((n, v) => n + (v ?? 0), 0))],
    ['文章阅读', number(data.views)],
    ['读至文末', percent(data.finished, data.views)],
    ['站内搜索', number(data.searches)],
  ]
  return <>
    <dl className="audience-summary" data-wide={metrics.some(([, value]) => value.length > 6)}>
      {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="audience-main">
      <Trend data={data} post={post}>
        <Select value={post?.id || ''} onChange={select} options={options} ariaLabel="查看访问趋势" />
      </Trend>
      <List title="热门文章" unit="阅读量" items={data.posts.filter(p => p.views > 0).slice(0, 5)}>{(row, index) =>
        <button className="audience-post" type="button" aria-label={'查看 ' + row.title + ' 的趋势'}
          aria-pressed={row.id === selection} onClick={() => select(row.id === selection ? '' : row.id)}>
          <span>{index + 1}</span><span title={row.title}>{row.title}</span><b>{number(row.views)}</b>
        </button>}
      </List>
    </div>
    <div className="audience-breakdown">
      {[['热门搜索', data.terms], ['无结果搜索', data.missing]].map(([title, items]) =>
        <List key={title} title={title} items={items}>{row =>
          <><span title={row.name}>{row.name}</span><b>{number(row.count)}</b></>}
        </List>)}
      <List title="文章间跳转" items={data.jumps}>{row =>
        <><span className="audience-pair"><span title={row.source}>{row.source}</span><ArrowRight size={14} aria-label="到" /><span title={row.target}>{row.target}</span></span><b>{number(row.count)}</b></>}
      </List>
    </div>
    <details className="audience-info smooth-details">
      <summary>
        <span>北京时间 · 已记录 {data.covered} 天</span>
        <span>统计说明 <ChevronDown size={14} aria-hidden="true" /></span>
      </summary>
      <p>访问包含文章和其他前台页面，同一读者多次打开会重复计数。读至文末按滚动到正文 99% 估算。</p>
      <p>搜索明细仅展示公开标签、分类和常用技术词，按天汇总，保留 60 天。</p>
    </details>
  </>
}

function LoadReport({ days, loadingHeight, selection, select, retry }) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    statisticsApi.getActivity(days).then(result => {
      if (active) setData(result)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [days])
  if (failed) return <p role="alert">访问统计暂时无法加载。<button type="button" onClick={retry}>重试</button></p>
  if (!data) return <p className="audience-note" role="status" style={{ minHeight: loadingHeight }}>正在加载访问统计…</p>
  return <Report data={data} selection={selection} select={select} />
}

export default function AudiencePanel() {
  const report = useRef(null)
  const [{ days, revision, loadingHeight }, setRequest] = useState({ days: 7, revision: 0 })
  const [selection, select] = useState('')
  function load(period) {
    // 切换或刷新时只保留高度，避免报表卸载导致页面滚动位置跳动。
    const height = report.current.offsetHeight
    setRequest(prev => ({ days: period, revision: prev.revision + 1, loadingHeight: height }))
  }
  const retry = () => load(days)
  return <section className="audience" aria-label="访问与阅读">
    <div className="audience-controls">
      <h3>访问与阅读</h3>
      <div className="audience-period">
        <SelectionIndicator active={days} />
        {[7, 30].map(n => <button type="button" key={n} aria-pressed={n === days}
          onClick={() => { if (n !== days) load(n) }}>{n} 天</button>)}
      </div>
      <button type="button" className="audience-refresh" onClick={retry} aria-label="刷新访问统计"><RotateCw size={15} /></button>
    </div>
    <div ref={report} className="audience-report">
      <LoadReport key={revision} days={days} loadingHeight={loadingHeight} selection={selection} select={select} retry={retry} />
    </div>
  </section>
}
