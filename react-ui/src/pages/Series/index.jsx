import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CalendarDays, Check, Circle, Orbit } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Loading from '../../components/ui/Loading'
import { setArticleRead, useReadingHistory, seriesProgress } from '../../utils/readingLibrary'
import { articlePath, seriesPath, useSeriesCatalog } from './catalog'
import './Series.css'

const number = n => String(n).padStart(2, '0')

function Cover({ cover, index }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="series-cover" aria-hidden="true">
      {cover && !failed
        ? <img src={cover} loading="lazy" alt="" onError={() => setFailed(true)} />
        : <span>{number(index + 1)}</span>}
    </div>
  )
}

function Progress({ read, total, percent }) {
  return (
    <div className="series-progress">
      <span>已读 {read} / {total} 篇</span>
      <div className="series-meter" role="progressbar" aria-label="专栏已读进度"
        aria-valuenow={percent} aria-valuetext={'已读 ' + read + ' / ' + total + ' 篇'}>
        <i style={{ width: percent + '%' }} />
      </div>
    </div>
  )
}

function Directory({ items, history }) {
  return (
    <>
      <header className="series-heading">
        <h1>专栏</h1>
        <p>按主题顺序阅读，进度保存在当前浏览器。</p>
      </header>
      <div className="series-directory">
        {items.map((series, index) => (
          <Link className="series-card" key={series.slug} to={seriesPath(series.slug)}>
            <Cover cover={series.cover} index={index} />
            <div className="series-summary">
              <h2>{series.title}</h2>
              {series.description && <p>{series.description}</p>}
              <Progress {...seriesProgress(series, history)} />
            </div>
            <ArrowRight size={19} aria-hidden="true" />
          </Link>
        ))}
      </div>
    </>
  )
}

function EmptyDirectory() {
  return (
    <section className="series-empty">
      <div className="series-shelf" aria-hidden="true"><i /><i /><i /><i /></div>
      <h1>专栏筹备中</h1>
      <p>专栏发布前，可以按时间浏览文章，或在知识图谱里查找相关主题。</p>
      <div className="series-actions">
        <Link to="/articles?view=timeline" className="series-primary"><CalendarDays size={17} />文章时间轴</Link>
        <Link to="/explore" className="series-secondary"><Orbit size={17} />知识图谱</Link>
      </div>
    </section>
  )
}

function SeriesDetail({ series, index, history }) {
  const [temporary, setTemporary] = useState(false)
  const { articles, title, slug, description, cover } = series
  const progress = seriesProgress(series, history)
  const { next, read } = progress
  const started = read > 0 || history.has(String(next?.id))

  return (
    <>
      <Link to="/series" className="series-back"><ArrowLeft size={16} />全部专栏</Link>
      <header className="series-feature">
        <Cover cover={cover} index={index} />
        <div className="series-summary">
          <h1>{title}</h1>
          {description && <p>{description}</p>}
          <Progress {...progress} />
          <Link className="series-primary" to={articlePath(next || articles[0], slug)}
            state={next && started ? { resumeReading: true } : null}>
            {!next ? '重新阅读' : started ? '继续阅读' : '开始阅读'}<ArrowRight size={16} />
          </Link>
        </div>
      </header>

      <div className="series-chapters-title">
        <h2>目录</h2>
        <small role="status">{temporary ? '浏览器未能保存，进度暂存于此标签页。' : '阅读进度保存在本机'}</small>
      </div>
      <ol className="series-chapters" aria-label="专栏文章">
        {articles.map((article, i) => {
          const position = history.get(String(article.id))
          const done = !!position?.completed
          return (
            <li className="series-chapter" key={article.id}>
              <Link to={articlePath(article, slug)}>
                <span className="series-number">{number(i + 1)}</span>
                <span>{article.title}
                  {position && !done && <small>上次读到 {Math.round(position.fraction * 100)}%</small>}
                </span>
              </Link>
              <button type="button" aria-label={(done ? '标为未读' : '标为已读') + '，' + article.title}
                aria-pressed={done} onClick={() => setTemporary(!setArticleRead(article.id, !done))}>
                {done ? <Check size={16} /> : <Circle size={13} />}{done ? '已读' : '标为已读'}
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}

export default function Series() {
  const { slug } = useParams()
  const { items, failed, retry } = useSeriesCatalog()
  const history = useReadingHistory()
  const index = items?.findIndex(item => item.slug === slug)

  let content
  if (failed) {
    content = (
      <div className="series-empty">
        <p role="alert">专栏暂时加载失败，请稍后重试。</p>
        <button className="series-secondary" onClick={retry}>重试</button>
      </div>
    )
  } else if (!items) {
    content = <Loading text="正在加载专栏…" />
  } else if (!slug) {
    content = items.length ? <Directory items={items} history={history} /> : <EmptyDirectory />
  } else if (index < 0) {
    content = (
      <section className="series-empty">
        <h1>专栏不存在或已下线</h1>
        <Link to="/series" className="series-secondary">返回专栏列表</Link>
      </section>
    )
  } else {
    content = <SeriesDetail key={slug} series={items[index]} index={index} history={history} />
  }

  return (
    <div className="page">
      <Header />
      <main key={slug} className="container series-main page-reveal">{content}</main>
      <Footer />
    </div>
  )
}
