import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowUpRight, Bookmark, LibraryBig, Route } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Loading from '../../components/ui/Loading'
import { articleApi } from '../../api/articles'
import { siteConfigApi } from '../../api/siteConfig'
import { recentReading, seriesProgress, useReadingHistory } from '../../utils/readingLibrary'
import { articlePath, published, seriesPath, useSeriesCatalog } from '../Series/catalog'
import './Home.css'

const dateOf = article => article.updated_at || article.published_at || article.created_at || ''

function selectArticles(articles, config) {
  const byId = new Map(articles.map(item => [item.id, item]))
  const ids = new Set(config.featured_article_ids || [])
  const featured = [...ids].map(id => byId.get(id)).filter(Boolean)
  const recent = articles.filter(item => !ids.has(item.id))
    .sort((a, b) => Date.parse(dateOf(b)) - Date.parse(dateOf(a)))
    .slice(0, config.recent_articles_count ?? 6)
  return { featured, recent }
}

function StarMap() {
  return (
    <Link className="home-map" to="/explore">
      <svg viewBox="0 0 410 186" fill="none" aria-hidden="true">
        <g stroke="currentColor" opacity=".3">
          <ellipse cx="209" cy="89" rx="185" ry="48" transform="rotate(-14 209 89)" />
          <ellipse cx="209" cy="89" rx="152" ry="65" transform="rotate(15 209 89)" strokeDasharray="3 6" />
          <circle cx="209" cy="89" r="69" strokeDasharray="2 6" />
        </g>
        <g stroke="currentColor" opacity=".65">
          <path d="M42 115 96 68 140 119 209 89 268 39 321 99 364 45M96 68 209 89 321 99 259 145 209 89M140 119 161 39 96 68M268 39 364 45" />
        </g>
        {[[42,115], [96,68,5], [140,119], [161,39], [268,39], [321,99,5], [364,45], [259,145]].map(([cx,cy,r=3]) =>
          <circle key={cx} cx={cx} cy={cy} r={r} fill="var(--bg-primary)" stroke="currentColor" strokeWidth="2" />)}
        <circle cx="209" cy="89" r="19" fill="var(--color-accent)" opacity=".35" />
        <path d="M209 71Q211 87 227 89Q211 91 209 107Q207 91 191 89Q207 87 209 71" fill="currentColor" />
        <g fill="currentColor" fontSize="13" fontFamily="monospace">
          <text x="74" y="52">RAG</text><text x="307" y="123">Agent</text><text x="114" y="144">Rust</text>
        </g>
      </svg>
      <span>探索星图 <ArrowUpRight size={16} /></span>
    </Link>
  )
}

function ArticleMeta({ article }) {
  const date = dateOf(article).slice(0, 10)
  return (
    <div className="home-meta">
      {article.category && <span>{article.category}</span>}
      {date && <time dateTime={date}>{date}</time>}
    </div>
  )
}

function Featured({ articles }) {
  const [lead, ...others] = articles
  return (
    <section aria-labelledby="home-featured">
      <h2 id="home-featured">精选文章</h2>
      <Link className="home-lead" to={articlePath(lead)}>
        <ArticleMeta article={lead} />
        <h3>{lead.title}</h3>
        {lead.excerpt && <p>{lead.excerpt}</p>}
        <span>阅读全文 <ArrowRight size={16} /></span>
      </Link>
      {others.map((article, i) => (
        <Link className="home-row" to={articlePath(article)} key={article.id}>
          <small>{String(i + 2).padStart(2, '0')}</small>
          <h3>{article.title}</h3><ArrowUpRight size={17} />
        </Link>
      ))}
    </section>
  )
}

function SeriesPreview({ history, items }) {
  return (
    <section aria-labelledby="home-series">
      <div className="home-heading">
        <h2 id="home-series">专栏</h2>
        <Link to="/series">全部专栏 <ArrowRight size={15} /></Link>
      </div>
      {items?.length ? items.slice(0, 3).map(series => {
        const { read, total } = seriesProgress(series, history)
        return (
          <Link key={series.slug} to={seriesPath(series.slug)} className="home-row">
            <LibraryBig size={18} /><h3>{series.title}</h3>
            <small>{read ? '已读 ' + read + ' / ' : ''}{total} 篇</small>
          </Link>
        )
      }) : (
        <Link className="home-row" to="/explore?view=routes">
          <Route size={19} /><h3>按主题探索阅读路线</h3><ArrowUpRight size={17} />
        </Link>
      )}
    </section>
  )
}

function Articles({ data, history, series }) {
  const { articles, config } = data
  const { featured, recent } = selectArticles(articles, config)
  const resume = recentReading(articles, history)
  return (
    <>
      {resume && (
        <Link className="home-resume" to={articlePath(resume)} state={{ resumeReading: true }}>
          <span><Bookmark size={16} />继续阅读</span>
          <strong>{resume.title}</strong>
          <span>{Math.round(history.get(String(resume.id)).fraction * 100)}% <ArrowRight size={16} /></span>
        </Link>
      )}
      <div className="home-columns">
        {featured.length > 0 && <Featured articles={featured} />}
        {(recent.length > 0 || articles.length === 0) && (
          <section aria-labelledby="home-recent">
            <div className="home-heading">
              <h2 id="home-recent">最近更新</h2>
              <Link to="/articles">查看全部 <ArrowRight size={15} /></Link>
            </div>
            {recent.map(item => (
              <Link className="home-row" to={articlePath(item)} key={item.id}>
                <div><ArticleMeta article={item} /><h3>{item.title}</h3></div>
                <ArrowUpRight size={17} />
              </Link>
            ))}
            {!articles.length && <p>暂无文章</p>}
          </section>
        )}
        <SeriesPreview items={series} history={history} />
      </div>
    </>
  )
}

export default function Home() {
  const [data, setData] = useState(null)
  const history = useReadingHistory()
  const { items } = useSeriesCatalog()
  useEffect(() => {
    let active = true
    Promise.all([
      articleApi.getList({ status: 'published' }),
      siteConfigApi.getConfig().catch(() => ({})),
    ]).then(([result, config]) => {
      if (active) setData({ articles: published(result.articles), config: config || {} })
    }).catch(() => { if (active) setData({ failed: true }) })
    return () => { active = false }
  }, [])

  return (
    <div className="page">
      <Header />
      <main className="main home">
        <div className="container fade-in">
          <section className="home-intro">
            <div>
              <h1>SiaBao 的个人博客</h1>
              <p>研究检索增强生成（RAG）和 AI Agent，记录 Rust 学习与工程实践。</p>
              <div className="home-actions">
                <Link to="/articles">浏览全部文章 <ArrowRight size={16} /></Link>
                <Link to="/projects">个人项目 <ArrowUpRight size={16} /></Link>
              </div>
            </div>
            <StarMap />
          </section>
          {!data ? <Loading text="加载文章中…" /> : data.failed
            ? <p role="alert">文章加载失败，请稍后重试。</p>
            : <Articles data={data} history={history} series={items} />}
        </div>
      </main>
      <Footer />
    </div>
  )
}
