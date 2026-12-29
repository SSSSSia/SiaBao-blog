import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import ArticleCard from '../../components/article/ArticleCard'
import Loading from '../../components/ui/Loading'
import { articleApi } from '../../api/articles'
import { siteConfigApi } from '../../api/siteConfig'
import { createCatalog } from '../../utils/articleCatalog'
import { recentReading, seriesProgress, useReadingHistory } from '../../utils/readingLibrary'
import { articlePath, published, seriesPath, useSeriesCatalog } from '../Series/catalog'
import './Home.css'

const dateOf = article => article.published_at || article.updated_at || article.created_at || ''

function homeData(articles, config) {
  const { categories } = createCatalog(articles)
  const byId = new Map(articles.map(item => [item.id, item]))
  const ids = new Set(config.featured_article_ids || [])
  const featured = [...ids].map(id => byId.get(id)).filter(Boolean)
  const recent = articles.filter(item => !ids.has(item.id))
    .sort((a, b) => Date.parse(dateOf(b)) - Date.parse(dateOf(a)))
    .slice(0, config.recent_articles_count ?? 6)
  return { articles, categories, featured, recent }
}

function Intro({ articles, categories, history }) {
  const resume = recentReading(articles, history)
  return (
    <section className='home-intro'>
      <h1 className='home-title'>SiaBao 的个人博客</h1>
      <p className='home-subtitle'>
        一个通过 Vibe Coding
        构建的极简风格个人博客，记录技术思考与生活点滴。{' '}
        <a
          href='https://github.com/SSSSSia/SiaBao-blog'
          target='_blank'
          rel='noopener noreferrer'
          className='home-github-link'
        >
          项目开源，欢迎交流与贡献
        </a>
        。
      </p>

      <div className='home-actions'>
        <Link to='/articles' className='home-link-primary'>
          浏览全部文章
        </Link>
        <Link to='/about' className='home-link-secondary'>
          了解作者
        </Link>
        {resume && (
          <Link className='home-link-secondary home-resume' to={articlePath(resume)}
            state={{ resumeReading: true }} title={resume.title}>
            继续阅读 <span>{resume.title}</span> {Math.round(history.get(String(resume.id)).fraction * 100)}%
          </Link>
        )}
      </div>

      <div className='home-topics'>
        {categories.slice(0, 3).map((category) => (
          <Link
            key={category.name}
            aria-label={category.name + ' 分类，' + category.count + ' 篇文章'}
            to={`/articles?category=${encodeURIComponent(category.slug)}`}
            className='home-topic'
          >
            <span>{category.name}</span>
            <span className='home-topic-count'>{category.count}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

function ArticleSection({ items, featured = false }) {
  const title = featured ? '精选文章' : '最新文章'
  const heading = <h2 className='section-title'>{title}</h2>
  return (
    <section className={featured ? 'home-section home-featured' : 'home-section'} aria-label={title}>
      {featured ? heading : (
        <div className='home-section-head'>
          {heading}
          <Link to='/articles' className='home-section-link'>查看全部</Link>
        </div>
      )}
      <div className='article-list'>
        {items.map(article => <ArticleCard key={article.id} article={article} featured={featured} />)}
        {!items.length && <p className='home-empty'>暂无文章</p>}
      </div>
    </section>
  )
}

function SeriesPreview({ items, history }) {
  if (!items?.length) return null
  return (
    <section className='home-section' aria-label='专栏'>
      <div className='home-section-head'>
        <h2 className='section-title'>专栏</h2>
        <Link to='/series' className='home-section-link'>全部专栏</Link>
      </div>
      <div className='home-topics'>
        {items.slice(0, 3).map(series => {
          const { read, total } = seriesProgress(series, history)
          return (
            <Link to={seriesPath(series.slug)} className='home-topic' key={series.slug}>
              <span>{series.title}</span>
              <span className='home-topic-count'>{read ? '已读 ' + read + ' / ' : ''}{total} 篇</span>
            </Link>
          )
        })}
      </div>
    </section>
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
      if (active) setData(homeData(published(result.articles), config || {}))
    }).catch(() => { if (active) setData({ failed: true }) })
    return () => { active = false }
  }, [])

  return (
    <div className='page'>
      <Header />
      <main className='main'>
        <div className='container fade-in'>
          {!data ? <Loading text='加载中...' /> : data.failed
            ? <p role='alert'>文章加载失败，请稍后重试。</p>
            : <>
                <Intro articles={data.articles} categories={data.categories} history={history} />
                {data.featured.length > 0 && <ArticleSection items={data.featured} featured />}
                <ArticleSection items={data.recent} />
                <SeriesPreview items={items} history={history} />
              </>}
        </div>
      </main>
      <Footer />
    </div>
  )
}
