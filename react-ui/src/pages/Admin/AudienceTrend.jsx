import { useId, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import Select from '../../components/ui/Select'

const tick = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const number = new Intl.NumberFormat('zh-CN')
const shortDate = date => date.slice(5).replace('-', '/')

function scaleTop(values, single) {
  // 单个观测值上方留出显示数字的空间，刻度优先采用整十和整五。
  const step = Math.max(1, ...values) / (single ? 3 : 4)
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(step)))
  return [1, 2, 3, 4, 5, 6, 8, 10].find(n => n * unit >= step) * unit * 4
}

// 每段曲线保持在两端真实值之间，中途缺失的日期断开，不能连到零点。
function paths(values, top) {
  const segments = []
  let start
  let line = ''
  values.forEach((value, i) => {
    if (value == null) return
    const x = (i + 0.5) * 1000 / values.length
    const y = 100 - value * 100 / top
    if (values[i - 1] == null) {
      start = x
      line = `M${x},${y}`
    } else {
      const previous = 100 - values[i - 1] * 100 / top
      const dx = 1000 / values.length
      line += ` C${x - dx * .6},${previous} ${x - dx * .4},${y} ${x},${y}`
    }
    if (values[i + 1] == null && start !== x) {
      segments.push({ line, area: line + ` L${x},100 H${start} Z` })
    }
  })
  return segments
}

function Plot({ dates, values, day, choose }) {
  const fill = useId()
  const single = values.filter(value => value != null).length === 1
  const top = scaleTop(values, single)
  const length = values.length
  const dense = length > 7
  const left = values.findIndex(n => n != null)
  const lines = paths(values, top)
  const move = (event, index) => {
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: length - 1 }[event.key]
    if (next == null) return
    event.preventDefault()
    event.currentTarget.parentElement.children[next]?.focus({ preventScroll: true })
  }

  return <div className="trend-graph">
    <div className="trend-scale" aria-hidden="true">
      {[4, 3, 2, 1, 0].map(n => <span key={n}>{tick.format(top * n / 4)}</span>)}
    </div>
    <div className="trend-plot">
      <div className="trend-grid" aria-hidden="true"><i /><i /><i /><i /><i /></div>
      {left > 0 && <div className="trend-gap" aria-hidden="true" style={{ width: left * 100 / length + '%' }}>
        {left / length >= .4 && '暂无记录'}
      </div>}
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".22" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
        </linearGradient></defs>
        {lines.map(({ line, area }) => <g key={line}>
          <path fill={`url(#${fill})`} d={area} />
          <path fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke"
            strokeLinecap="round" d={line} />
        </g>)}
      </svg>
      <div className="trend-points" role="group" aria-label="逐日趋势">
        {values.map((value, i) => (
          <button type="button" key={dates[i]}
            aria-label={dates[i] + '，' + (value == null ? '暂无记录' : number.format(value) + ' 次')}
            tabIndex={day === i ? 0 : -1} aria-pressed={day === i}
            onKeyDown={event => move(event, i)}
            onPointerEnter={event => { if (event.pointerType === 'mouse') choose(i) }}
            onFocus={() => choose(i)} onClick={() => choose(i)}>
            {value != null && (single
              ? <i className="trend-single" aria-hidden="true" style={{ height: value * 100 / top + '%' }}>
                  <b>{tick.format(value)}</b>
                </i>
              : <span className={dense ? 'trend-point-small' : ''} style={{ bottom: value * 100 / top + '%' }} />)}
          </button>
        ))}
      </div>
    </div>
    <div className={'trend-ticks' + (dense ? ' trend-month' : '')} aria-hidden="true">
      {dates.map((date, i) => (!dense || i % 6 === 0 || i === length - 1) &&
        <span key={date} className={i === day ? 'trend-current' : ''}>{shortDate(date)}</span>)}
    </div>
  </div>
}

export default function AudienceTrend({ data, post, select }) {
  const values = (post || data).daily
  const [day, choose] = useState(values.length - 1)
  const options = [{ value: '', label: '全站访问趋势' }, ...data.posts.map(p => ({ value: p.id, label: p.title }))]
  const detail = values[day] == null ? '暂无记录' : number.format(values[day]) + ' 次'

  return <>
    <div className="trend-tools">
      <Select value={post?.id || ''} onChange={select} options={options} ariaLabel="查看访问趋势" />
      <div className="trend-day">
        <button type="button" onClick={() => choose(day - 1)} disabled={!day} aria-label="前一天">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span aria-live="polite">{shortDate(data.dates[day])} · <b>{detail}</b></span>
        <button type="button" onClick={() => choose(day + 1)} disabled={day === values.length - 1} aria-label="后一天">
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
    <Plot dates={data.dates} values={values} day={day} choose={choose} />
    {post && <p className="audience-note trend-post-detail">
      <strong>{post.title}</strong>
      文章阅读 {number.format(post.views)} 次 · 读至文末 {post.views ? Math.round(100 * post.finished / post.views) + '%' : '—'}
      {post.change == null ? ' · 暂无完整上期数据' : ' · 较上期 ' + (post.change > 0 ? '+' : '') + number.format(post.change) + ' 次'}
    </p>}
  </>
}
