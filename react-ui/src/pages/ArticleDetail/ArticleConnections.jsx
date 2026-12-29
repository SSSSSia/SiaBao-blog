import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, BookOpen, Check, Circle } from 'lucide-react'
import { seriesApi } from '../../api/series'
import { setArticleRead } from '../../utils/readingLibrary'
import ArticleConcepts from '../Explore/ArticleConcepts'
import { articlePath, published, seriesPath } from '../Series/catalog'
import './ArticleConnections.css'

function SeriesNavigation({ article, series, collections }) {
  if (!series) return null
  const { slug, title, articles } = series
  const index = articles.findIndex(item => item.id === article.id)
  const previous = articles[index - 1]
  const next = articles[index + 1]

  return (
    <nav className="article-series" aria-label="专栏导航">
      <div className="article-series-row">
        <Link to={seriesPath(slug)}><BookOpen size={17} />{title}</Link>
        <span>第 {index + 1} / {articles.length} 篇</span>
      </div>
      {(previous || next) && (
        <div className="article-neighbors">
          {previous && (
            <Link to={articlePath(previous, slug)}>
              <small><ArrowLeft size={15} />上一篇</small>{previous.title}
            </Link>
          )}
          {next && (
            <Link className="article-next" to={articlePath(next, slug)}>
              <small>下一篇<ArrowRight size={15} /></small>{next.title}
            </Link>
          )}
        </div>
      )}
      {collections.length > 1 && (
        <div className="article-series-other">
          切换专栏
          {collections.filter(item => item !== series).map(item => (
            <Link key={item.slug} to={articlePath(article, item.slug)} replace>{item.title}</Link>
          ))}
        </div>
      )}
    </nav>
  )
}

// 后端只返回可访问的引用。保留失效链接的显示文字和原有行内格式，避免误改外链与本篇锚点。
function checkLinks(root, article, outgoing) {
  const present = new Set()
  for (const row of [article, ...outgoing]) {
    present.add('/articles/' + row.id)
    if (row.public_path) present.add(decodeURI(row.public_path))
  }
  for (const element of root.querySelectorAll('a[href]')) {
    try {
      const url = new URL(element.getAttribute('href'), window.location.href)
      if (url.origin !== window.location.origin) continue
      const path = decodeURI(url.pathname).replace(/\/$/, '')
      if (/^\/(articles|posts)\/[^/]+$/.test(path) && !present.has(path)) {
        element.replaceWith(...element.childNodes)
      }
    } catch {
      // 无法识别的地址保留原文。
    }
  }
}

function References({ article, contentRef }) {
  const [links, setLinks] = useState(null)
  useEffect(() => {
    let cancelled = false
    seriesApi.links(article.id).then(result => {
      if (cancelled || !contentRef.current || !Array.isArray(result?.outgoing)) return
      const outgoing = published(result.outgoing)
      const incoming = published(result.incoming)
      checkLinks(contentRef.current, article, outgoing)
      if (incoming.length || outgoing.length) setLinks({ outgoing, incoming })
    }).catch(() => {
      // 引用索引不可用时保留已渲染的正文，不推断链接失效。
    })
    return () => { cancelled = true }
  }, [article, contentRef])

  if (!links) return null
  return (
    <div className="article-references">
      {[['本文引用', links.outgoing], ['引用本文', links.incoming]].map(([title, items]) =>
        items.length > 0 && (
          <nav key={title} aria-label={title}>
            <h3>{title}</h3>
            {items.map(item => <Link key={item.id} to={articlePath(item)}>{item.title}</Link>)}
          </nav>
        ),
      )}
    </div>
  )
}

export default function ArticleConnections({ article, series, collections, completed, dismissResume, contentRef }) {
  const [temporary, setTemporary] = useState(false)
  const toggleRead = () => {
    dismissResume()
    setTemporary(!setArticleRead(article.id, !completed))
  }
  return (
    <>
      <div className="article-completion">
        <button className="reading-action" onClick={toggleRead} aria-pressed={completed}>
          {completed ? <><Check size={16} />已读 · 标为未读</> : <><Circle size={14} />标为已读</>}
        </button>
        {temporary && <small role="status">当前进度仅保留在此标签页。</small>}
      </div>
      <SeriesNavigation article={article} series={series} collections={collections} />
      <ArticleConcepts article={article} />
      <References article={article} contentRef={contentRef} />
    </>
  )
}
