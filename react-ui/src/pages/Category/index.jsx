import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { FolderOpen, Tag } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Sidebar from '../../components/layout/Sidebar'
import ArticleCard from '../../components/article/ArticleCard'
import Pagination from '../../components/ui/Pagination'
import Loading from '../../components/ui/Loading'
import { usePublicCatalog } from '../../queries/publicArticles'
import { nameOf } from '../../utils/articleCatalog'
import { resolveFilter } from '../ArticleList/filters'
import './Category.css'

const PAGE_SIZE = 10

export default function Category({ kind = 'category' }) {
  const { slug } = useParams()
  const { data, isError, refetch } = usePublicCatalog()
  const isTag = kind === 'tag'
  const title = isTag ? '标签' : '分类'
  const Icon = isTag ? Tag : FolderOpen
  const name = resolveFilter(isTag ? data?.tags : data?.categories, slug)
  const articles = data?.articles.filter(article => isTag
    ? article.tags?.some(tag => nameOf(tag) === name)
    : nameOf(article.category) === name)

  return (
    <div className="page">
      <Header />
      <main className="main">
        {isError ? (
          <div className="container empty-state" role="alert">
            <p>文章加载失败，请稍后重试。</p>
            <button type="button" className="btn" onClick={() => refetch()}>重试</button>
          </div>
        ) : !data ? (
          <Loading text="加载文章中..." />
        ) : !articles.length ? (
          <div className="container empty-state">
            <Icon size={64} />
            <h3>{title}不存在</h3>
            <p>您访问的{title}不存在或已被删除。</p>
            <Link to="/articles" className="btn">浏览所有文章</Link>
          </div>
        ) : (
          <div className="container main-grid fade-in">
            <div className="main-content">
              <div className="page-header">
                <h1 className="page-title"><Icon size={28} />{name}</h1>
                <p className="page-description">共 <strong>{articles.length}</strong> 篇文章</p>
              </div>
              <TopicArticles key={slug} articles={articles} />
            </div>
            <div className="main-sidebar">
              <Sidebar categories={data.categories} tags={data.tags} />
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}

function TopicArticles({ articles }) {
  const [page, setPage] = useState(1)
  const pages = Math.ceil(articles.length / PAGE_SIZE)
  const current = Math.min(page, pages)
  return (
    <>
      <div className="article-list">
        {articles.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
          .map(article => <ArticleCard key={article.id} article={article} />)}
      </div>
      {pages > 1 && (
        <Pagination currentPage={current} totalPages={pages} onPageChange={next => {
          setPage(next)
          window.scrollTo({ top: 0, behavior: 'instant' })
        }} />
      )}
    </>
  )
}
