import { Link } from 'react-router-dom'
import { Calendar, Eye, Heart, Clock } from 'lucide-react'
import dayjs from 'dayjs'
import { nameOf, tagsByName } from '../../utils/articleCatalog'
import SearchHighlight from './SearchHighlight'
import './ArticleCard.css'

function resolveArticleRouteId(article) {
  const { id, slug, article_id: articleId } = article || {}

  if (typeof id === 'string' || typeof id === 'number') {
    return String(id)
  }

  if (id && typeof id === 'object') {
    if (typeof id.id === 'string' || typeof id.id === 'number') {
      return String(id.id)
    }
    if (typeof id.value === 'string' || typeof id.value === 'number') {
      return String(id.value)
    }
  }

  if (typeof articleId === 'string' || typeof articleId === 'number') {
    return String(articleId)
  }

  if (typeof slug === 'string' && slug.trim()) {
    return slug.trim()
  }

  return ''
}

function Term({ kind, name, selection, onFilter, children }) {
  const isTag = kind === 'tag'
  const className = isTag ? 'tag' : 'article-card-category'
  if (!onFilter) return <span className={className}>{children}</span>
  const active = selection?.[kind] === name
  const label = (active ? '移除' : '按') + (isTag ? '标签 ' : '分类 ') + name + ' 筛选'
  return (
    <button type="button" className={className} aria-pressed={active} aria-label={label} title={label}
      onClick={() => onFilter({ [kind]: active ? null : name })}>
      {children}
    </button>
  )
}

export default function ArticleCard({ article, featured = false, query, to, onClick, selection, onFilter }) {
  const {
    title,
    excerpt,
    category,
    tags,
    stats,
    publishedAt,
    readingTime,
  } = article

  const routeId = resolveArticleRouteId(article)
  const articleUrl = article.public_path || (routeId ? `/articles/${encodeURIComponent(routeId)}` : '/articles')
  const summary = query && article.match_excerpt ? article.match_excerpt : excerpt

  const categoryName = nameOf(category)
  const tagNames = [...tagsByName(tags).keys()]

  const publishedDate =
    publishedAt ||
    article.published_at ||
    article.updatedAt ||
    article.updated_at

  // 筛选按钮与文章链接并列，避免按钮嵌在链接里。
  const metadata = (
    <>
      <div className='article-card-meta'>
        {categoryName && (
          <Term kind="category" name={categoryName} selection={selection} onFilter={onFilter}>
            {categoryName}
          </Term>
        )}

        <div className='article-card-stats'>
          <span className='meta-item'>
            <Calendar size={14} />
            {publishedDate ? dayjs(publishedDate).format('YYYY-MM-DD') : '日期未知'}
          </span>

          {readingTime && (
            <span className='meta-item'>
              <Clock size={14} />
              {readingTime} 分钟
            </span>
          )}

          {stats?.views !== undefined && (
            <span className='meta-item'>
              <Eye size={14} />
              {stats.views}
            </span>
          )}

          {stats?.likes !== undefined && (
            <span className='meta-item'>
              <Heart size={14} />
              {stats.likes}
            </span>
          )}
        </div>
      </div>

      {tagNames.length > 0 && (
        <div className='article-card-tags'>
          {tagNames.map(name => (
            <Term key={name} kind="tag" name={name} selection={selection} onFilter={onFilter}>
              #<SearchHighlight text={name} query={query} />
            </Term>
          ))}
        </div>
      )}
    </>
  )

  return (
    <article
      className={`article-card ${featured ? 'article-card-featured' : ''}`}
    >
      <Link to={to || articleUrl} onClick={onClick} className='article-card-link'>
        <h2 className='article-card-title'><SearchHighlight text={title} query={query} /></h2>
        {query && article.match_heading && (
          <span className='article-match-heading'>
            <SearchHighlight text={article.match_heading} query={query} />
          </span>
        )}
        {summary && (
          <p className='article-card-excerpt'><SearchHighlight text={summary} query={query} /></p>
        )}

        {!onFilter && metadata}
      </Link>
      {onFilter && metadata}
    </article>
  )
}
