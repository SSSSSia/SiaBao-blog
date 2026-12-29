import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, Check, Orbit } from 'lucide-react'
import { seriesApi } from '../../api/series'
import { seriesProgress, useReadingHistory } from '../../utils/readingLibrary'
import { articlePath, seriesPath } from '../Series/catalog'
import { conceptPath } from './concepts'
import { publishedArticles, readingGroups } from './exploreData'
import { ResearchComparison } from './Research'

function RouteGroup({ group, history }) {
  const { read, total, next } = seriesProgress(group, history)
  const [expanded, setExpanded] = useState(false)
  const preview = Math.max(4, group.articles.indexOf(next) + 1)
  const visible = expanded ? group.articles : group.articles.slice(0, preview)
  const { slug } = group
  return (
    <section className="reading-route">
      <header>
        <h3>
          {slug
            ? <Link to={seriesPath(slug)}>{group.title}<ArrowRight size={17} /></Link>
            : group.title}
        </h3>
        {group.id && !slug && <Link to={conceptPath(group.id)}><Orbit size={14} />进入图谱</Link>}
      </header>
      {group.description && <p>{group.description}</p>}
      <span className="reading-route-count">已读 {read} / {total}</span>
      <ol>
        {visible.map((post, index) => {
          const progress = history.get(String(post.id))
          const resume = post === next && progress && !progress.completed
          return (
            <li key={post.id}>
              <Link to={articlePath(post, slug)} state={resume ? { resumeReading: true } : null}
                aria-current={post === next ? 'step' : undefined}>
                <span className="reading-route-step">
                  {progress?.completed ? <Check size={14} aria-label="已读" /> : index + 1}
                </span>
                {post.title}
                {post === next && <small>{progress ? '继续阅读' : read ? '下一篇' : '从这里开始'}</small>}
              </Link>
            </li>
          )
        })}
      </ol>
      {total > preview && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? '收起' : '展开剩余 ' + (total - preview) + ' 篇'}
        </button>
      )}
    </section>
  )
}

async function getRoutes() {
  const [articles, series] = await Promise.all([publishedArticles(), seriesApi.list().catch(() => [])])
  const byId = new Map(articles.map(article => [article.id, article]))
  const published = series.map(group => ({
    ...group,
    articles: group.articles.map(article => byId.get(article.id)).filter(Boolean),
  })).filter(group => group.articles.length)
  return published.length
    ? { title: '按专栏阅读', groups: published }
    : { title: '按主题阅读', groups: readingGroups(articles) }
}

export default function ReadingRoutes() {
  const history = useReadingHistory()
  const [routes, setRoutes] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const { hash } = useLocation()

  useEffect(() => {
    let active = true
    getRoutes().then(data => {
      if (active) setRoutes(data)
    }).catch(() => {
      if (active) setRoutes({ failed: true })
    })
    return () => { active = false }
  }, [attempt])

  useEffect(() => {
    if (routes && hash === '#research') document.getElementById('research')?.scrollIntoView?.()
  }, [hash, routes])

  return (
    <div className="reading-routes">
      {!routes ? <p role="status">正在整理阅读路线…</p>
        : routes.failed ? (
          <p role="alert">阅读路线加载失败。<button type="button" onClick={() => {
            setRoutes(null)
            setAttempt(value => value + 1)
          }}>重试</button></p>
        ) : routes.groups.length ? (
          <>
            <h2>{routes.title}</h2>
            <p>{routes.groups[0].slug
              ? '按作者编排的顺序阅读，已读进度保存在本机。'
              : '文章按发布时间从早到晚排列，已读进度保存在本机。'}</p>
            <div className="reading-route-list">
              {routes.groups.map(group => <RouteGroup key={group.slug || group.id || 'latest'} group={group} history={history} />)}
            </div>
          </>
        ) : <p role="status">暂时没有可读文章，可以先浏览下方的技术对照。</p>}
      <ResearchComparison />
    </div>
  )
}
