import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import './Heatmap.css'

const dateLabel = day => dayjs(day).format('YYYY年M月D日')

// 按季度排版，窄屏把下半年换到第二行，日期不缩放成不可辨认的文字。
function calendar(year) {
  return [0, 3, 6, 9].map(first => {
    const start = dayjs(`${year}-01-01`).month(first)
    const days = start.add(3, 'month').diff(start, 'day')
    return {
      months: [first + 1, first + 2, first + 3],
      offset: start.day() + 1,
      dates: Array.from({ length: days }, (_, i) => start.add(i, 'day').format('YYYY-MM-DD')),
    }
  })
}

export default function Heatmap({ data = {}, year, years = [], onYearChange, busy = false }) {
  const activeYear = year || dayjs().year()
  const quarters = useMemo(() => calendar(activeYear), [activeYear])
  const days = useMemo(() => Object.keys(data).filter(day => data[day]?.count > 0).sort(), [data])
  const [picked, pick] = useState(null)
  const selected = picked && data[picked] ? picked : days.at(-1)
  const index = days.indexOf(selected)
  const total = days.reduce((sum, day) => sum + data[day].count, 0)
  const current = years.indexOf(activeYear)
  const prevYear = current >= 0 ? years[current + 1] : null
  const nextYear = years[current - 1]

  return (
    <section className="dashboard-card heatmap-section" aria-label="写作活跃度" aria-busy={busy}>
      <div className="heatmap-header">
        <h2><CalendarDays size={18} aria-hidden="true" />写作活跃度</h2>
        <span className="heatmap-summary">发布 {total} 篇 · 写作 {days.length} 天</span>
        <div className="heatmap-year-switch">
          <button type="button" disabled={!prevYear || busy} aria-label={`上一年（${prevYear || '无更多年份'}）`}
            onClick={() => onYearChange?.(prevYear)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <span>{activeYear} 年</span>
          <button type="button" disabled={!nextYear || busy} aria-label={`下一年（${nextYear || '已是最新'}）`}
            onClick={() => onYearChange?.(nextYear)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="heatmap-grid" role="group" aria-label="写作热力图">
        {quarters.map(({ dates, offset, months }) => (
          <div className="heat-quarter" key={dates[0]}>
            <div aria-hidden="true" className="heat-months">
              {months.map(month => <span key={month}>{month}月</span>)}
            </div>
            <div className="heat-days">
              {dates.map((date, i) => {
                const count = data[date]?.count
                const style = !i ? { gridRow: offset } : undefined
                if (!count) return <span key={date} style={style} aria-hidden="true" />
                return <button key={date} type="button" style={style}
                  data-level={Math.min(count, 4)} aria-pressed={selected === date}
                  aria-label={dateLabel(date) + '，发布 ' + count + ' 篇'}
                  onPointerEnter={event => { if (event.pointerType === 'mouse') pick(date) }}
                  onFocus={() => pick(date)} onClick={() => pick(date)} />
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="heatmap-footer">
        {selected ? <div className="heatmap-day">
          <button type="button" disabled={index < 1} onClick={() => pick(days[index - 1])}
            aria-label="上一个写作日"><ChevronLeft size={16} aria-hidden="true" /></button>
          <span>{dayjs(selected).format('M 月 D 日')} · {data[selected].count} 篇</span>
          <button type="button" disabled={index === days.length - 1} onClick={() => pick(days[index + 1])}
            aria-label="下一个写作日"><ChevronRight size={16} aria-hidden="true" /></button>
        </div> : <span>这一年还没有发布记录</span>}
        <div className="heatmap-legend" aria-hidden="true">
          少{[0, 1, 2, 3, 4].map(n => <span key={n} data-level={n} />)}多
        </div>
      </div>
      {selected && <ul className="heat-titles" aria-live="polite" aria-label={dateLabel(selected) + '发布的文章'}>
        {data[selected].articles?.map((article, i) => <li key={i}>{article.title}</li>)}
      </ul>}
    </section>
  )
}
