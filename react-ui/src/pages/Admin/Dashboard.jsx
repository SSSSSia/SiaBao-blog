import { useState } from 'react'
import { keepPreviousData, QueryClient, useQuery } from '@tanstack/react-query'
import { CalendarDays, Eye, Files, FolderOpen, PenLine, RotateCw, Tags } from 'lucide-react'
import { Link } from 'react-router-dom'
import { statisticsApi } from '../../api/statistics'
import Heatmap from './Heatmap'
import AudiencePanel from './AudiencePanel'
import OperationsPanel from './OperationsPanel'
import './Dashboard.css'

const overview = [
  { key: 'total_articles', label: '文章总数', icon: Files, tone: 'violet' },
  { key: 'total_views', label: '总浏览量', icon: Eye, tone: 'blue' },
  { key: 'category_count', label: '分类数', icon: FolderOpen, tone: 'teal' },
  { key: 'tag_count', label: '标签数', icon: Tags, tone: 'amber' },
]
const number = new Intl.NumberFormat('zh-CN')
const calendar = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
})

function Retry({ name, retry }) {
  return <div className="dashboard-retry" role="alert">
    <span>{name}暂时无法加载</span>
    <button type="button" onClick={retry} aria-label={'重试加载' + name}>
      <RotateCw size={14} aria-hidden="true" /> 重试
    </button>
  </div>
}

function Overview({ client }) {
  const stats = useQuery({
    queryKey: ['overview'], queryFn: () => statisticsApi.getStatistics(),
  }, client)
  if (stats.isError) return <Retry name="概览" retry={() => stats.refetch()} />
  const data = stats.data?.data ?? stats.data
  return <dl className="dashboard-overview" aria-label="博客概览" aria-busy={stats.isPending}>
    {overview.map(item => (
      <div key={item.key} className="dashboard-card dashboard-stat">
        <dt>
          <span className={'stat-symbol stat-' + item.tone}><item.icon size={20} aria-hidden="true" /></span>
          {item.label}
        </dt>
        <dd>
          <strong>{data?.[item.key] == null ? '—' : number.format(data[item.key])}</strong>
          {item.key === 'total_articles' && data?.published_articles != null && data?.draft_count != null && (
            <span>已发布 {number.format(data.published_articles)} · 草稿 {number.format(data.draft_count)}</span>
          )}
        </dd>
      </div>
    ))}
  </dl>
}

function WritingPanel({ client }) {
  const [year, setYear] = useState(null)
  const map = useQuery({
    queryKey: ['writing', year],
    queryFn: async () => {
      const response = await statisticsApi.getHeatmap(year)
      const data = response?.data ?? response
      // 初次不传年份，返回后用实际年份复用同一份记录。
      if (data?.year && data.year !== year) client.setQueryData(['writing', data.year], data)
      return data
    },
    placeholderData: keepPreviousData,
  }, client)
  if (map.isError) return <Retry name="写作活跃度" retry={() => map.refetch()} />
  if (map.isPending) return <p role="status" className="dashboard-card dashboard-wait">正在加载写作活跃度…</p>
  return <Heatmap key={map.data.year} data={map.data.dates} year={map.data.year}
    years={map.data.years} onYearChange={setYear} busy={map.isFetching} />
}

export default function Dashboard() {
  // 后台独立使用内存缓存，离开页面不向前台或本机存储留存管理员数据。
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false } },
  }))

  return (
    <div className="dashboard-page">
      <div className="dashboard-heading">
        <h1>仪表盘</h1>
        <span className="dashboard-date"><CalendarDays size={15} aria-hidden="true" />{calendar.format(new Date())}</span>
        <Link to="/admin/articles/new" className="dashboard-create">
          <PenLine size={16} aria-hidden="true" /> 写文章
        </Link>
      </div>
      <Overview client={client} />
      <OperationsPanel />
      <AudiencePanel />
      <WritingPanel client={client} />
    </div>
  )
}
